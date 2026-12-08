-- Adds how far the member has read in each report thread, one marker per thread, so reading one thread
-- does not mark the others read. A plain timestamp.
-- Up Migration

alter table support_conversations
  add column member_read_at timestamptz;

-- Only the web server may read or change it. The operator console and the notification sender cannot.
grant select (member_read_at) on support_conversations to cva_api;
grant update (member_read_at) on support_conversations to cva_api;

-- Down Migration

revoke select (member_read_at) on support_conversations from cva_api;
revoke update (member_read_at) on support_conversations from cva_api;

alter table support_conversations
  drop column member_read_at;
