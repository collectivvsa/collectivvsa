-- Adds the colour an operator picks for the emblem drawn beside their support replies. Empty means never
-- chosen. The emblem's shape is the same for every operator and is not stored.
-- Up Migration

alter table admin_accounts
  add column support_emblem_color text;

-- The web server may read it, to draw the emblem in a member's support thread. The operator console may
-- read and change it.
grant select (support_emblem_color) on admin_accounts to cva_api;
grant select (support_emblem_color) on admin_accounts to cva_admin;
grant update (support_emblem_color) on admin_accounts to cva_admin;

-- Down Migration

revoke select (support_emblem_color) on admin_accounts from cva_api;
revoke select (support_emblem_color) on admin_accounts from cva_admin;
revoke update (support_emblem_color) on admin_accounts from cva_admin;

alter table admin_accounts
  drop column support_emblem_color;
