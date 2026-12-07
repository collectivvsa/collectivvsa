-- Up Migration

alter table participants add column team_can_write_enc bytea;
grant select (team_can_write_enc) on participants to cva_api;

-- Down Migration

alter table participants drop column if exists team_can_write_enc;
