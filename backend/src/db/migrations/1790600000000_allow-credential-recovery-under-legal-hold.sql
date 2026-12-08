-- Lets a member recover their sign-in while their group is under a legal hold: the web server may change a
-- held member row only when nothing but sign-in credential columns change.
-- Up Migration

-- Every other column of the row must stay the same, so a column not in the list stays protected.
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

-- Down Migration

create or replace function cva_reject_write_under_legal_hold() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
begin
  if current_user <> 'cva_api' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.initiative_id is distinct from old.initiative_id then
    raise exception 'cva_api may not re-parent %.initiative_id (audit round 27)', tg_table_name;
  end if;
  iid := case when tg_op = 'DELETE' then old.initiative_id else new.initiative_id end;
  if cva_read_hold_serialized(iid, current_user) then
    raise exception 'cva_api may not % % under a legal hold — preserved evidence is immutable (audit round 25/27)', tg_op, tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
