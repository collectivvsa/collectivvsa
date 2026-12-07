-- Up Migration

alter table participants add column emblem_enc bytea;

grant select (emblem_enc) on participants to cva_api;

-- Down Migration

revoke select (emblem_enc) on participants from cva_api;
alter table participants drop column emblem_enc;
