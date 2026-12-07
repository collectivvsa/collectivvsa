-- Up Migration

revoke all privileges on admin_refresh_tokens from cva_api;

revoke all privileges on admin_access_log from cva_api;

revoke all privileges on admin_accounts from cva_api;
grant select (id, support_display_name, support_avatar) on admin_accounts to cva_api;

grant select (id) on support_messages to cva_admin;

-- Down Migration

revoke select (id) on support_messages from cva_admin;

revoke select (id, support_display_name, support_avatar) on admin_accounts from cva_api;
grant select, insert, update, delete on admin_accounts to cva_api;
grant select, insert, update, delete on admin_refresh_tokens to cva_api;
grant select, insert on admin_access_log to cva_api;
