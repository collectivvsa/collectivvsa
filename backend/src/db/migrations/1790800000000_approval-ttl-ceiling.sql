-- Caps a legal-request approval at seven days. The function that records an approval checks the
-- approver's secret first, then refuses an expiry more than seven days ahead, allowing five minutes
-- for clock drift.
-- Up Migration

create or replace function record_authorization(
  p_approver_id uuid,
  p_secret      text,
  p_action      text,
  p_target      text,
  p_case_ref    text,
  p_expires_at  timestamptz
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hash text;
  v_id   uuid;
begin
  select secret_hash into v_hash from public.compliance_approvers where id = p_approver_id and revoked_at is null;
  if v_hash is null then
    raise exception 'record_authorization: unknown or revoked approver' using errcode = '28000';
  end if;
  if public.crypt(p_secret, v_hash) is distinct from v_hash then
    raise exception 'record_authorization: approver secret does not match' using errcode = '28000';
  end if;
  if p_expires_at > now() + interval '7 days' + interval '5 minutes' then
    raise exception 'record_authorization: an approval may not expire more than 7 days from now'
      using errcode = '22023';
  end if;
  insert into public.compliance_authorizations (action, target, case_ref, approver_id, expires_at)
    values (p_action, p_target, p_case_ref, p_approver_id, p_expires_at)
    returning id into v_id;
  return v_id;
end;
$$;

-- Down Migration

create or replace function record_authorization(
  p_approver_id uuid,
  p_secret      text,
  p_action      text,
  p_target      text,
  p_case_ref    text,
  p_expires_at  timestamptz
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hash text;
  v_id   uuid;
begin
  select secret_hash into v_hash from public.compliance_approvers where id = p_approver_id and revoked_at is null;
  if v_hash is null then
    raise exception 'record_authorization: unknown or revoked approver' using errcode = '28000';
  end if;
  if public.crypt(p_secret, v_hash) is distinct from v_hash then
    raise exception 'record_authorization: approver secret does not match' using errcode = '28000';
  end if;
  insert into public.compliance_authorizations (action, target, case_ref, approver_id, expires_at)
    values (p_action, p_target, p_case_ref, p_approver_id, p_expires_at)
    returning id into v_id;
  return v_id;
end;
$$;
