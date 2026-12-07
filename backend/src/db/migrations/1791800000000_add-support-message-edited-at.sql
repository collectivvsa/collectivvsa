-- Up Migration

alter table support_messages add column edited_at timestamptz;

grant select (edited_at) on support_messages to cva_admin;

-- Down Migration
revoke select (edited_at) on support_messages from cva_admin;
alter table support_messages drop column edited_at;
