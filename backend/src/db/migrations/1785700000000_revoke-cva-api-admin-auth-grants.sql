-- Takes away the web server's access to operator sessions and the operator access log, and limits its
-- access to operator accounts to reading the id, support name and avatar.
-- Up Migration

-- The web server may not read or write operator sessions or the operator access log.
revoke all privileges on admin_refresh_tokens from cva_api;

revoke all privileges on admin_access_log from cva_api;

-- On operator accounts, the web server may read only the id, support name and avatar, never the password
-- hash or TOTP secret.
revoke all privileges on admin_accounts from cva_api;
grant select (id, support_display_name, support_avatar) on admin_accounts to cva_api;

-- The operator console may also read the id of each support message.
grant select (id) on support_messages to cva_admin;

-- Down Migration

revoke select (id) on support_messages from cva_admin;

revoke select (id, support_display_name, support_avatar) on admin_accounts from cva_api;
grant select, insert, update, delete on admin_accounts to cva_api;
grant select, insert, update, delete on admin_refresh_tokens to cva_api;
grant select, insert on admin_access_log to cva_api;
