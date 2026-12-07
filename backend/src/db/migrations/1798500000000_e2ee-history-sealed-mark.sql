-- Up Migration

alter table initiatives add column history_sealed_at timestamptz;
grant select (history_sealed_at), update (history_sealed_at) on initiatives to cva_api;

-- Down Migration

revoke select (history_sealed_at), update (history_sealed_at) on initiatives from cva_api;
alter table initiatives drop column if exists history_sealed_at;
