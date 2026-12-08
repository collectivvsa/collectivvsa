-- A function that tells an approver how many different approvers have approved a matter so far, counting
-- only unused, unexpired approvals by unrevoked approvers. It returns a number, never the approvals.
-- Up Migration

create or replace function count_distinct_approvals(
  p_action   text,
  p_target   text,
  p_case_ref text
) returns integer
language sql
security definer
set search_path = public
stable
as $$
  select count(distinct ca.approver_id)::int
    from compliance_authorizations ca
    join compliance_approvers ap on ap.id = ca.approver_id
   where ca.action = p_action
     and ca.target = p_target
     and ca.case_ref = p_case_ref
     and ca.consumed_at is null
     and ca.expires_at > now()
     and ap.revoked_at is null;
$$;

-- Only the approver role may call it. That role cannot read the approvals table itself.
revoke execute on function count_distinct_approvals(text, text, text) from public;
grant execute on function count_distinct_approvals(text, text, text) to cva_compliance_approver;

-- Down Migration
drop function if exists count_distinct_approvals(text, text, text);
