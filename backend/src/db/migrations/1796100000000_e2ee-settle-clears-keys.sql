-- When the timed sweeps end a lapsed handover offer or return request, they also clear the salt and the
-- locked private key kept with its password hash.
-- Up Migration

-- Ends return requests whose proof window or available period has run out, clearing the password hash, its
-- salt and locked key, and the link secrets. In a frozen or held group only the secrets are cleared.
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
           pending_password_salt = null,
           pending_private_key_by_password = null,
           link_selector = null,
           link_verifier_hash = null,
           link_token = null
     where x.initiative_id = iid
       and ((x.status = 'awaiting_proof' and x.proof_expires_at <= now())
         or (x.status = 'pending' and x.eligible_at + make_interval(days => p_pending_days) <= now()))
       and (not held
         or x.pending_password_hash is not null
         or x.pending_password_salt is not null
         or x.pending_private_key_by_password is not null
         or x.link_selector is not null
         or x.link_verifier_hash is not null
         or x.link_token is not null);
    get diagnostics n = row_count;
    settled := settled + n;
  end loop;

  return settled;
end;
$$;

-- Ends handover offers past their deadline, or whose maker's credential was retired or its key changed,
-- clearing the password hash, its salt and the locked key. In a frozen or held group only these are
-- cleared.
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
           outgoing_password_hash = null,
           outgoing_password_salt = null,
           outgoing_private_key_by_password = null
     where o.initiative_id = iid
       and o.status = 'offered'
       and (o.expires_at <= now() or not exists (
             select 1 from public.organizer_credentials oc
              where oc.id = o.from_credential_id
                and oc.revoked_at is null
                and oc.auth_generation = o.from_auth_generation))
       and (not held
         or o.outgoing_password_hash is not null
         or o.outgoing_password_salt is not null
         or o.outgoing_private_key_by_password is not null);
    get diagnostics n = row_count;
    settled := settled + n;
  end loop;

  return settled;
end;
$$;

-- Down Migration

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
