-- Makes approvals of legal actions go through a database function that checks the approver's secret, so
-- the approvers' role can record an approval only with the secret of the approver it names.
-- Up Migration
create extension if not exists pgcrypto;

-- Checks the presented secret against the approver's bcrypt hash (pgcrypto) inside the database, then
-- records the approval under that approver. It runs with its owner's rights.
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
set search_path = public
as $$
declare
  v_hash text;
  v_id   uuid;
begin
  select secret_hash into v_hash from compliance_approvers where id = p_approver_id and revoked_at is null;
  if v_hash is null then
    raise exception 'record_authorization: unknown or revoked approver' using errcode = '28000';
  end if;
  if crypt(p_secret, v_hash) is distinct from v_hash then
    raise exception 'record_authorization: approver secret does not match' using errcode = '28000';
  end if;
  insert into compliance_authorizations (action, target, case_ref, approver_id, expires_at)
    values (p_action, p_target, p_case_ref, p_approver_id, p_expires_at)
    returning id into v_id;
  return v_id;
end;
$$;

-- Takes away the approvers' role's direct insert and its read of secret hashes, and lets it call only the
-- function.
revoke insert on compliance_authorizations from cva_compliance_approver;
revoke select (secret_hash) on compliance_approvers from cva_compliance_approver;
revoke execute on function record_authorization(uuid, text, text, text, text, timestamptz) from public;
grant execute on function record_authorization(uuid, text, text, text, text, timestamptz) to cva_compliance_approver;

-- Down Migration
revoke execute on function record_authorization(uuid, text, text, text, text, timestamptz) from cva_compliance_approver;
drop function if exists record_authorization(uuid, text, text, text, text, timestamptz);
grant insert on compliance_authorizations to cva_compliance_approver;
grant select (secret_hash) on compliance_approvers to cva_compliance_approver;
