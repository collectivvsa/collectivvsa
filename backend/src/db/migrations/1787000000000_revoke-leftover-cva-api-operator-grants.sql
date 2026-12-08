-- Takes away the web server's right to change or delete operator chat messages and to change operator
-- avatars, and all its access to ad revenue. It keeps reading the avatars.
-- Up Migration

revoke update, delete on operator_chat_messages from cva_api;

revoke insert, update, delete on admin_support_avatars from cva_api;

revoke all privileges on ads_revenue_daily from cva_api;

-- Down Migration

grant update, delete on operator_chat_messages to cva_api;
grant insert, update, delete on admin_support_avatars to cva_api;
grant select, insert, update on ads_revenue_daily to cva_api;
