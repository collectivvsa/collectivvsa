-- Up Migration

alter table admin_accounts add column real_name text;
alter table admin_accounts add column contact_email text;

grant update, delete on operator_chat_messages to cva_admin;
grant update, delete on operator_chat_messages to cva_api;

-- Down Migration
revoke update, delete on operator_chat_messages from cva_api;
revoke update, delete on operator_chat_messages from cva_admin;
alter table admin_accounts drop column if exists contact_email;
alter table admin_accounts drop column if exists real_name;
