-- Lets a legal-request approver sign in through the operator account system. Adds a role to each operator
-- account, operator or approver, and links an approver record to the account it signs in with.
-- Up Migration

alter table admin_accounts
  add column role text not null default 'operator';

-- The role can only be 'operator' or 'approver'.
alter table admin_accounts
  add constraint admin_accounts_role_known check (role in ('operator', 'approver'));

-- The operator console may read the role. It is read from the database on each operator request, so a
-- change of role applies at once.
grant select (role) on admin_accounts to cva_admin;

-- Links an approver record to at most one sign-in account. Optional, since an approver can still approve
-- with an id and secret. Deleting the account clears the link and keeps the approver record.
alter table compliance_approvers
  add column admin_account_id uuid references admin_accounts (id) on delete set null;

create unique index compliance_approvers_admin_account_idx
  on compliance_approvers (admin_account_id)
  where admin_account_id is not null;

-- The approver role may read the link, to find which approver the signed-in account is.
grant select (admin_account_id) on compliance_approvers to cva_compliance_approver;

-- Down Migration
drop index if exists compliance_approvers_admin_account_idx;
alter table compliance_approvers drop column if exists admin_account_id;
alter table admin_accounts drop constraint if exists admin_accounts_role_known;
alter table admin_accounts drop column if exists role;
