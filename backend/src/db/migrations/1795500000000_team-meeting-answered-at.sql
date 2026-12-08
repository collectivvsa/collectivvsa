-- Adds when a member last answered a private meeting invitation, a plain timestamp the web server may set,
-- so the organizing team sees the conversation as waiting. The answer itself stays encrypted.
-- Up Migration

alter table team_messages add column answered_at timestamptz;
grant update (answered_at) on team_messages to cva_api;

-- Down Migration

revoke update (answered_at) on team_messages from cva_api;
alter table team_messages drop column answered_at;
