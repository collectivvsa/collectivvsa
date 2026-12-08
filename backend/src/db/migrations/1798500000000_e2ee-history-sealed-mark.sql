-- Adds when a group's history was marked sealed, after which the web server takes members' words only in
-- sealed form. A plain timestamp that only the web server may read and set.
-- Up Migration

alter table initiatives add column history_sealed_at timestamptz;
grant select (history_sealed_at), update (history_sealed_at) on initiatives to cva_api;

-- Down Migration

revoke select (history_sealed_at), update (history_sealed_at) on initiatives from cva_api;
alter table initiatives drop column if exists history_sealed_at;
