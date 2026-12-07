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
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_approver_id uuid;
  v_id          uuid;
begin
  select id into v_approver_id
    from public.compliance_approvers
   where admin_account_id = p_admin_account_id and revoked_at is null;

  if v_approver_id is null then
    raise exception 'record_authorization_by_account: no active approver for this account' using errcode = '28000';
  end if;

  insert into public.compliance_authorizations (action, target, case_ref, approver_id, expires_at)
    values (p_action, p_target, p_case_ref, v_approver_id, p_expires_at)
    returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function record_authorization_by_account(uuid, text, text, text, timestamptz) from public;
revoke execute on function record_authorization_by_account(uuid, text, text, text, timestamptz)
  from cva_compliance_approver;
grant execute on function record_authorization_by_account(uuid, text, text, text, timestamptz)
  to cva_admin;

-- Down Migration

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

revoke execute on function record_authorization_by_account(uuid, text, text, text, timestamptz) from public;
revoke execute on function record_authorization_by_account(uuid, text, text, text, timestamptz) from cva_admin;
grant execute on function record_authorization_by_account(uuid, text, text, text, timestamptz)
  to cva_compliance_approver;
