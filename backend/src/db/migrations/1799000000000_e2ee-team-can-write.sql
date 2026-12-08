-- Adds whether a member's app reports that it can write to the organizing team yet, which the organizers
-- see in that member's conversation. One value under the group's content key, with no time. Only the web
-- server may read it.
-- Up Migration

alter table participants add column team_can_write_enc bytea;
grant select (team_can_write_enc) on participants to cva_api;

-- Down Migration

alter table participants drop column if exists team_can_write_enc;
