-- Up Migration

alter table support_messages drop column admin_display_name;
alter table support_messages drop column admin_avatar;

alter table support_messages add column admin_id uuid references admin_accounts(id) on delete set null;

grant select (handle, sender_role, body, created_at, admin_id) on support_messages to cva_admin;

-- Down Migration

alter table support_messages drop column if exists admin_id;
alter table support_messages add column admin_display_name text;
alter table support_messages add column admin_avatar text;
grant select (handle, sender_role, body, created_at, admin_display_name, admin_avatar)
  on support_messages to cva_admin;
