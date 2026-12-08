-- Adds the legal hold on a group, separate from the operator's moderation freeze, and the approver records
-- that legal actions require.
-- Up Migration

-- The legal hold flag marks a group whose data is kept for a legal request. The operator console cannot
-- read it.
alter table initiatives add column legal_hold boolean not null default false;

-- One row per approver of legal actions, with a hash of their personal secret, never the secret itself. A
-- revoked approver's row is kept.
create table compliance_approvers (
  id          uuid primary key default gen_random_uuid(),
  label       text not null,
  secret_hash text not null,
  added_at    timestamptz not null default now(),
  added_by    text,
  revoked_at  timestamptz
);

-- One row per approval of a legal action on a group for a case. Each approval has an expiry time and is
-- marked when used.
create table compliance_authorizations (
  id          uuid primary key default gen_random_uuid(),
  action      text not null,
  target      text not null,
  case_ref    text not null,
  approver_id uuid not null references compliance_approvers(id),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  consumed_at timestamptz
);
create index compliance_authorizations_open_idx
  on compliance_authorizations (action, target, case_ref)
  where consumed_at is null;

-- The approvers' role of the legal-request tools (cva_compliance_approver) may only read the approver list
-- and add approvals.
select cva_create_dev_role_or_raise('cva_compliance_approver', 'cva_compliance_approver_dev_password');
do $$
begin
  execute format('grant connect on database %I to cva_compliance_approver', current_database());
end
$$;
grant usage on schema public to cva_compliance_approver;
grant select (id, label, secret_hash, revoked_at) on compliance_approvers to cva_compliance_approver;
grant insert on compliance_authorizations to cva_compliance_approver;

-- Down Migration
drop table if exists compliance_authorizations;
drop table if exists compliance_approvers;
do $$
begin
  execute format('revoke all privileges on database %I from cva_compliance_approver', current_database());
  drop role if exists cva_compliance_approver;
exception when others then
  raise notice 'cva_compliance_approver left in place (grants may exist elsewhere): %', sqlerrm;
end
$$;
alter table initiatives drop column if exists legal_hold;
