-- Up Migration

revoke insert, update on operator_broadcasts from cva_api;

revoke select, insert on operator_chat_messages from cva_api;
revoke select, insert, update, delete on operator_chat_bookmarks from cva_api;

-- Down Migration

grant insert, update on operator_broadcasts to cva_api;
grant select, insert on operator_chat_messages to cva_api;
grant select, insert, update, delete on operator_chat_bookmarks to cva_api;
