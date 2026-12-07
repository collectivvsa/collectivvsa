-- Up Migration

alter table admin_accounts
  add column support_emblem_color text;

grant select (support_emblem_color) on admin_accounts to cva_api;
grant select (support_emblem_color) on admin_accounts to cva_admin;
grant update (support_emblem_color) on admin_accounts to cva_admin;

-- Down Migration

revoke select (support_emblem_color) on admin_accounts from cva_api;
revoke select (support_emblem_color) on admin_accounts from cva_admin;
revoke update (support_emblem_color) on admin_accounts from cva_admin;

alter table admin_accounts
  drop column support_emblem_color;
