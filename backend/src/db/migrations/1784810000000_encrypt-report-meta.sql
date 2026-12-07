-- Up Migration

alter table reports add column meta_enc bytea;

grant select (meta_enc) on reports to cva_admin;
alter table reports drop column snapshot_kind;
alter table reports drop column resolution;

-- Down Migration

alter table reports add column snapshot_kind text;
alter table reports add column resolution text;
grant select (snapshot_kind, resolution) on reports to cva_admin;
revoke select (meta_enc) on reports from cva_admin;
alter table reports drop column meta_enc;
