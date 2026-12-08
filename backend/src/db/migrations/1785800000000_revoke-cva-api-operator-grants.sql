-- Takes away the web server's right to write operator broadcasts, to read or add operator chat messages,
-- and to touch their bookmarks.
-- Up Migration

-- The web server may read broadcasts, to show them to members, but not write them.
revoke insert, update on operator_broadcasts from cva_api;

revoke select, insert on operator_chat_messages from cva_api;
revoke select, insert, update, delete on operator_chat_bookmarks from cva_api;

-- Down Migration

grant insert, update on operator_broadcasts to cva_api;
grant select, insert on operator_chat_messages to cva_api;
grant select, insert, update, delete on operator_chat_bookmarks to cva_api;
