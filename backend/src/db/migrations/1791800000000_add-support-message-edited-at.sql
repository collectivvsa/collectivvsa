-- Adds when a support message was last edited, so an edited message, by a member or an operator, shows as
-- edited. Empty means no edit was recorded.
-- Up Migration

alter table support_messages add column edited_at timestamptz;

-- The operator console may read it but not change it. Edits are written by the web server.
grant select (edited_at) on support_messages to cva_admin;

-- Down Migration
revoke select (edited_at) on support_messages from cva_admin;
alter table support_messages drop column edited_at;
