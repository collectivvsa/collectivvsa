-- Adds a plain franking tag to a team message an organizer's app re-sealed from the group's history. The
-- server checks it against the plain words before replacing them, and readers' apps check the words
-- against it.
-- Up Migration

alter table team_messages add column franking_tag text;
-- The web server may change a team message's body, its sealed mark and its tag.
grant update (body_enc, body_sealed, franking_tag) on team_messages to cva_api;

-- Down Migration

revoke update (body_sealed, franking_tag) on team_messages from cva_api;
alter table team_messages drop column if exists franking_tag;
