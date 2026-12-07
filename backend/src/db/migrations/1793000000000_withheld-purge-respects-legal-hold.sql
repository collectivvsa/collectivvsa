-- Up Migration

create or replace function cva_purge_expired_withheld_posts(retention_days integer)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  iid text;
  held boolean;
  destroyed integer := 0;
  n integer;
begin
  if retention_days is null or retention_days < 0 then
    raise exception 'cva_purge_expired_withheld_posts: retention_days must be a non-negative integer, got %', retention_days;
  end if;

  for iid in
    select distinct p.initiative_id
      from posts p
     where p.withheld_at is not null
       and p.withheld_counter_notice_at is null
       and p.withheld_at < now() - make_interval(days => retention_days)
     order by 1
  loop
    select (i.frozen or i.legal_hold) into held
      from initiatives i
     where i.id = iid
       for update;

    if coalesce(held, true) then
      continue;
    end if;

    delete from posts p
     where p.initiative_id = iid
       and p.withheld_at is not null
       and p.withheld_counter_notice_at is null
       and p.withheld_at < now() - make_interval(days => retention_days);
    get diagnostics n = row_count;
    destroyed := destroyed + n;
  end loop;

  return destroyed;
end;
$$;

revoke all on function cva_purge_expired_withheld_posts(integer) from public;
grant execute on function cva_purge_expired_withheld_posts(integer) to cva_close_worker;

create or replace function cva_reject_write_under_legal_hold() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
  credential_columns constant text[] := array[
    'password_hash',
    'recovery_selector',
    'recovery_verifier_hash',
    'recovery_code_acknowledged',
    'auth_generation',
    'spent_recovery_selector',
    'spent_recovery_verifier_hash',
    'spent_recovery_at'
  ];
begin
  if current_user not in ('cva_api', 'cva_close_worker') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.initiative_id is distinct from old.initiative_id then
    raise exception '% may not re-parent %.initiative_id (audit round 27)', current_user, tg_table_name;
  end if;
  iid := case when tg_op = 'DELETE' then old.initiative_id else new.initiative_id end;
  if cva_read_hold_serialized(iid, current_user) then
    if tg_op = 'UPDATE'
       and tg_table_name = 'participants'
       and (to_jsonb(old) - credential_columns) = (to_jsonb(new) - credential_columns) then
      return new;
    end if;
    raise exception '% may not % % under a legal hold — preserved evidence is immutable (audit round 25/27; close worker added 2026-10-04)', current_user, tg_op, tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Down Migration

create or replace function cva_reject_write_under_legal_hold() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
  credential_columns constant text[] := array[
    'password_hash',
    'recovery_selector',
    'recovery_verifier_hash',
    'recovery_code_acknowledged',
    'auth_generation',
    'spent_recovery_selector',
    'spent_recovery_verifier_hash',
    'spent_recovery_at'
  ];
begin
  if current_user <> 'cva_api' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.initiative_id is distinct from old.initiative_id then
    raise exception 'cva_api may not re-parent %.initiative_id (audit round 27)', tg_table_name;
  end if;
  iid := case when tg_op = 'DELETE' then old.initiative_id else new.initiative_id end;
  if cva_read_hold_serialized(iid, current_user) then
    if tg_op = 'UPDATE'
       and tg_table_name = 'participants'
       and (to_jsonb(old) - credential_columns) = (to_jsonb(new) - credential_columns) then
      return new;
    end if;
    raise exception 'cva_api may not % % under a legal hold — preserved evidence is immutable (audit round 25/27)', tg_op, tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke execute on function cva_purge_expired_withheld_posts(integer) from cva_close_worker;
drop function if exists cva_purge_expired_withheld_posts(integer);
