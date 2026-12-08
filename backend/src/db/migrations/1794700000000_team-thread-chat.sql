-- Adds when a message in a member's team conversation was last edited, shown on the message, and how far
-- the member has read that conversation.
-- Up Migration

-- The web server may change a message's encrypted text and its edit time.
alter table team_messages add column edited_at timestamptz;
grant update (body_enc, edited_at) on team_messages to cva_api;

-- How far the member has read, a plain timestamp. Only the web server may read or set it.
alter table participants add column read_team_at timestamptz;
grant select (read_team_at), insert (read_team_at), update (read_team_at) on participants to cva_api;

-- Down Migration

revoke select (read_team_at), insert (read_team_at), update (read_team_at) on participants from cva_api;
alter table participants drop column read_team_at;
revoke update (body_enc, edited_at) on team_messages from cva_api;
alter table team_messages drop column edited_at;
