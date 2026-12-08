-- Adds the support name and avatar an operator chooses, and a copy of them on each operator reply.
-- Up Migration

alter table admin_accounts add column support_display_name text;
alter table admin_accounts add column support_avatar text;

alter table support_messages add column admin_display_name text;
alter table support_messages add column admin_avatar text;

-- The operator console may also read the copied name and avatar on messages.
grant select (handle, sender_role, body, created_at, admin_display_name, admin_avatar)
  on support_messages to cva_admin;

-- Down Migration

alter table support_messages drop column if exists admin_avatar;
alter table support_messages drop column if exists admin_display_name;
alter table admin_accounts drop column if exists support_avatar;
alter table admin_accounts drop column if exists support_display_name;
