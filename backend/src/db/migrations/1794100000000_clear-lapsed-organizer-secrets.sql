-- Clears the password hashes and email-link secrets of lapsed organizer return requests and handover
-- offers on a timed sweep, rather than when someone next opens them. Adds an 'expired' status for return
-- requests.
-- Up Migration

-- A return request can also end as 'expired'.
alter table organizer_returns
  drop constraint organizer_returns_status_check,
  add constraint organizer_returns_status_check
    check (status in ('awaiting_proof', 'pending', 'completed', 'stopped', 'proof_failed', 'superseded', 'expired'));

-- Ends return requests whose proof window or available period has run out and clears their password hash
-- and link secrets. In a group that is frozen or under a legal hold only the secrets are cleared.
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

-- The closing process may run it on its timed sweep without any access to the table, and the web server
-- may run it for one group.
revoke all on function cva_settle_lapsed_return_requests(integer, text) from public;
grant execute on function cva_settle_lapsed_return_requests(integer, text) to cva_close_worker;
grant execute on function cva_settle_lapsed_return_requests(integer, text) to cva_api;

-- Ends handover offers past their deadline, or whose maker does not hold the seat under the same key
-- version, and clears the password hash. In a frozen or legally held group only the hash is cleared.
create or replace function cva_settle_dead_handover_offers(p_initiative_id text default null)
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
  for iid in
    select distinct o.initiative_id
      from public.organizer_handover_offers o
     where (p_initiative_id is null or o.initiative_id = p_initiative_id)
       and o.status = 'offered'
       and (o.expires_at <= now() or not exists (
             select 1 from public.organizer_credentials oc
              where oc.id = o.from_credential_id
                and oc.revoked_at is null
                and oc.auth_generation = o.from_auth_generation))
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

    update public.organizer_handover_offers o
       set status = case when held then o.status when o.expires_at <= now() then 'expired' else 'withdrawn' end,
           decided_at = case when held then o.decided_at else now() end,
           outgoing_password_hash = null
     where o.initiative_id = iid
       and o.status = 'offered'
       and (o.expires_at <= now() or not exists (
             select 1 from public.organizer_credentials oc
              where oc.id = o.from_credential_id
                and oc.revoked_at is null
                and oc.auth_generation = o.from_auth_generation))
       and (not held or o.outgoing_password_hash is not null);
    get diagnostics n = row_count;
    settled := settled + n;
  end loop;

  return settled;
end;
$$;

-- The same callers: the closing process on its sweep, and the web server for one group.
revoke all on function cva_settle_dead_handover_offers(text) from public;
grant execute on function cva_settle_dead_handover_offers(text) to cva_close_worker;
grant execute on function cva_settle_dead_handover_offers(text) to cva_api;

-- Down Migration

revoke execute on function cva_settle_dead_handover_offers(text) from cva_api;
revoke execute on function cva_settle_dead_handover_offers(text) from cva_close_worker;
drop function if exists cva_settle_dead_handover_offers(text);
revoke execute on function cva_settle_lapsed_return_requests(integer, text) from cva_api;
revoke execute on function cva_settle_lapsed_return_requests(integer, text) from cva_close_worker;
drop function if exists cva_settle_lapsed_return_requests(integer, text);

update organizer_returns set status = 'superseded' where status = 'expired';
alter table organizer_returns
  drop constraint organizer_returns_status_check,
  add constraint organizer_returns_status_check
    check (status in ('awaiting_proof', 'pending', 'completed', 'stopped', 'proof_failed', 'superseded'));
