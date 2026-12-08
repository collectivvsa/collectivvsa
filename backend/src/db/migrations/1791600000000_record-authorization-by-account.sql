-- A function that records an approval for the approver linked to a signed-in account, instead of checking
-- a presented secret. It refuses an account with no linked, unrevoked approver.
-- Up Migration

create or replace function record_authorization_by_account(
  p_admin_account_id uuid,
  p_action           text,
  p_target           text,
  p_case_ref         text,
  p_expires_at       timestamptz
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_approver_id uuid;
  v_id          uuid;
begin
  select id into v_approver_id
    from compliance_approvers
   where admin_account_id = p_admin_account_id and revoked_at is null;

  if v_approver_id is null then
    raise exception 'record_authorization_by_account: no active approver for this account' using errcode = '28000';
  end if;

  insert into compliance_authorizations (action, target, case_ref, approver_id, expires_at)
    values (p_action, p_target, p_case_ref, v_approver_id, p_expires_at)
    returning id into v_id;
  return v_id;
end;
$$;

-- Only the approver role may call it.
revoke execute on function record_authorization_by_account(uuid, text, text, text, timestamptz) from public;
grant execute on function record_authorization_by_account(uuid, text, text, text, timestamptz)
  to cva_compliance_approver;

-- Down Migration
drop function if exists record_authorization_by_account(uuid, text, text, text, timestamptz);
