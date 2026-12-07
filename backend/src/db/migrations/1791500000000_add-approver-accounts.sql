-- Up Migration

alter table admin_accounts
  add column role text not null default 'operator';

alter table admin_accounts
  add constraint admin_accounts_role_known check (role in ('operator', 'approver'));

grant select (role) on admin_accounts to cva_admin;

alter table compliance_approvers
  add column admin_account_id uuid references admin_accounts (id) on delete set null;

create unique index compliance_approvers_admin_account_idx
  on compliance_approvers (admin_account_id)
  where admin_account_id is not null;

grant select (admin_account_id) on compliance_approvers to cva_compliance_approver;

-- Down Migration
drop index if exists compliance_approvers_admin_account_idx;
alter table compliance_approvers drop column if exists admin_account_id;
alter table admin_accounts drop constraint if exists admin_accounts_role_known;
alter table admin_accounts drop column if exists role;
