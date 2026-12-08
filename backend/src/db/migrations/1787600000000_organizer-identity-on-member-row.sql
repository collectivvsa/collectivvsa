-- Adds the organizer's emblem to their member row, encrypted under the group's content key (emblem_enc),
-- beside their avatar and display name.
-- Up Migration

alter table participants add column emblem_enc bytea;

-- Grants the web server read access to the new column.
grant select (emblem_enc) on participants to cva_api;

-- Down Migration

revoke select (emblem_enc) on participants from cva_api;
alter table participants drop column emblem_enc;
