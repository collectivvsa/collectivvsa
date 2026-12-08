-- Extends the legal-hold guard to handover offers, return requests and takedown cases. While a group is
-- frozen or under a legal hold, no app role may add, change or delete these rows, except to clear a held
-- secret.
-- Up Migration

-- Tells the guard whether a group is frozen or under a legal hold. It takes a lock that applying a hold or
-- a freeze also needs, so the answer stands for the rest of the write.
create or replace function cva_read_hold_or_freeze_serialized(iid text, invoker text) returns boolean
  language plpgsql
  security definer
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  is_held boolean;
begin
  if invoker = 'cva_api' then
    select (frozen or legal_hold) into is_held from public.initiatives where id = iid for share;
  else
    perform pg_advisory_xact_lock(hashtext('legal_hold_vs_push_prune'), hashtext(iid));
    select (frozen or legal_hold) into is_held from public.initiatives where id = iid;
  end if;
  return coalesce(is_held, false);
end;
$$;

-- Each app role may call it, since the guard runs as the role making the write.
revoke all on function cva_read_hold_or_freeze_serialized(text, text) from public;
grant execute on function cva_read_hold_or_freeze_serialized(text, text) to cva_api, cva_close_worker, cva_admin, cva_notification_worker;

-- For the web server, the closing process, the operator console and the notification sender: refuses
-- moving a row to another group, and in a frozen or held group refuses every write except emptying a held
-- secret.
create or replace function cva_reject_held_write_except_secret_clear() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
  secret_columns constant text[] := array[
    'outgoing_password_hash',
    'pending_password_hash',
    'link_selector',
    'link_verifier_hash',
    'link_token'
  ];
  before_row jsonb;
  after_row jsonb;
  k text;
begin
  if current_user not in ('cva_api', 'cva_close_worker', 'cva_admin', 'cva_notification_worker') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.initiative_id is distinct from old.initiative_id then
    raise exception '% may not re-parent %.initiative_id', current_user, tg_table_name;
  end if;
  iid := case when tg_op = 'DELETE' then old.initiative_id else new.initiative_id end;
  if not cva_read_hold_or_freeze_serialized(iid, current_user) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'UPDATE' then
    before_row := to_jsonb(old);
    after_row := to_jsonb(new);
    if (before_row - secret_columns) = (after_row - secret_columns) then
      foreach k in array secret_columns loop
        if (after_row -> k) is distinct from (before_row -> k) and (after_row -> k) <> 'null'::jsonb then
          raise exception '% may not set %.% under a legal hold or a freeze: a held secret may only be cleared', current_user, tg_table_name, k;
        end if;
      end loop;
      return new;
    end if;
  end if;
  raise exception '% may not % % under a legal hold or a freeze. Preserved rows are immutable; only clearing a held secret is allowed', current_user, tg_op, tg_table_name;
end;
$$;

-- Applies the guard to every insert, change and deletion on the three tables.
create trigger cva_hold_guard before insert or update or delete on organizer_handover_offers
  for each row execute function cva_reject_held_write_except_secret_clear();
create trigger cva_hold_guard before insert or update or delete on organizer_returns
  for each row execute function cva_reject_held_write_except_secret_clear();
create trigger cva_hold_guard before insert or update or delete on withheld_cases
  for each row execute function cva_reject_held_write_except_secret_clear();

-- Extends the sweep of lapsed return requests: once a group is neither frozen nor held, a pending request
-- left with no password hash, which is what a stop during a hold leaves, is recorded as stopped.
create or replace function cva_settle_lapsed_return_requests(p_pending_days integer, p_initiative_id text default null)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
  held boolean;
  settled integer := 0;
  n integer;
begin
  if p_pending_days is null or p_pending_days < 0 then
    raise exception 'cva_settle_lapsed_return_requests: p_pending_days must be a non-negative integer, got %', p_pending_days;
  end if;

  for iid in
    select distinct x.initiative_id
      from public.organizer_returns x
     where (p_initiative_id is null or x.initiative_id = p_initiative_id)
       and ((x.status = 'awaiting_proof' and x.proof_expires_at <= now())
         or (x.status = 'pending' and x.eligible_at + make_interval(days => p_pending_days) <= now())
         or (x.status = 'pending' and x.pending_password_hash is null))
     order by 1
  loop
    held := null;
    select (i.frozen or i.legal_hold) into held
      from public.initiatives i
     where i.id = iid
       for share;
    if held is null then
      continue;
    end if;

    update public.organizer_returns x
       set status = case
                      when held then x.status
                      when (x.status = 'awaiting_proof' and x.proof_expires_at <= now())
                        or (x.status = 'pending' and x.eligible_at + make_interval(days => p_pending_days) <= now())
                        then 'expired'
                      else 'stopped'
                    end,
           decided_at = case when held then x.decided_at else now() end,
           pending_password_hash = null,
           link_selector = null,
           link_verifier_hash = null,
           link_token = null
     where x.initiative_id = iid
       and ((x.status = 'awaiting_proof' and x.proof_expires_at <= now())
         or (x.status = 'pending' and x.eligible_at + make_interval(days => p_pending_days) <= now())
         or (x.status = 'pending' and x.pending_password_hash is null))
       and (not held
         or x.pending_password_hash is not null
         or x.link_selector is not null
         or x.link_verifier_hash is not null
         or x.link_token is not null);
    get diagnostics n = row_count;
    settled := settled + n;
  end loop;

  return settled;
end;
$$;

-- Down Migration

drop trigger if exists cva_hold_guard on withheld_cases;
drop trigger if exists cva_hold_guard on organizer_returns;
drop trigger if exists cva_hold_guard on organizer_handover_offers;
drop function if exists cva_reject_held_write_except_secret_clear();
revoke execute on function cva_read_hold_or_freeze_serialized(text, text) from cva_api, cva_close_worker, cva_admin, cva_notification_worker;
drop function if exists cva_read_hold_or_freeze_serialized(text, text);

create or replace function cva_settle_lapsed_return_requests(p_pending_days integer, p_initiative_id text default null)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
  held boolean;
  settled integer := 0;
  n integer;
begin
  if p_pending_days is null or p_pending_days < 0 then
    raise exception 'cva_settle_lapsed_return_requests: p_pending_days must be a non-negative integer, got %', p_pending_days;
  end if;

  for iid in
    select distinct x.initiative_id
      from public.organizer_returns x
     where (p_initiative_id is null or x.initiative_id = p_initiative_id)
       and ((x.status = 'awaiting_proof' and x.proof_expires_at <= now())
         or (x.status = 'pending' and x.eligible_at + make_interval(days => p_pending_days) <= now()))
     order by 1
  loop
    held := null;
    select (i.frozen or i.legal_hold) into held
      from public.initiatives i
     where i.id = iid
       for share;
    if held is null then
      continue;
    end if;

    update public.organizer_returns x
       set status = case when held then x.status else 'expired' end,
           decided_at = case when held then x.decided_at else now() end,
           pending_password_hash = null,
           link_selector = null,
           link_verifier_hash = null,
           link_token = null
     where x.initiative_id = iid
       and ((x.status = 'awaiting_proof' and x.proof_expires_at <= now())
         or (x.status = 'pending' and x.eligible_at + make_interval(days => p_pending_days) <= now()))
       and (not held
         or x.pending_password_hash is not null
         or x.link_selector is not null
         or x.link_verifier_hash is not null
         or x.link_token is not null);
    get diagnostics n = row_count;
    settled := settled + n;
  end loop;

  return settled;
end;
$$;
