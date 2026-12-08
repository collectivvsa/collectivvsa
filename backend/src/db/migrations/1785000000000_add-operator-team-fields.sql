-- Adds an operator's real name and contact email, shown to other operators, and lets operators change and
-- delete chat messages.
-- Up Migration

alter table admin_accounts add column real_name text;
alter table admin_accounts add column contact_email text;

-- The operator console may also change and delete operator chat messages, and so may the web server.
grant update, delete on operator_chat_messages to cva_admin;
grant update, delete on operator_chat_messages to cva_api;

-- Down Migration
revoke update, delete on operator_chat_messages from cva_api;
revoke update, delete on operator_chat_messages from cva_admin;
alter table admin_accounts drop column if exists contact_email;
alter table admin_accounts drop column if exists real_name;
