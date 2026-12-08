-- Redefines the approval function with each table named with its schema and the session's temporary tables
-- searched last, so a temporary table cannot stand in for the approver list.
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
