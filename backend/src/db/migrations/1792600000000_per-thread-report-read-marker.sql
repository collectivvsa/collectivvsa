-- Up Migration

alter table support_conversations
  add column member_read_at timestamptz;

grant select (member_read_at) on support_conversations to cva_api;
grant update (member_read_at) on support_conversations to cva_api;

-- Down Migration

revoke select (member_read_at) on support_conversations from cva_api;
revoke update (member_read_at) on support_conversations from cva_api;

alter table support_conversations
  drop column member_read_at;
