-- Moves the kind of reported content and the operator's outcome on a report into one column encrypted
-- under the group's content key (meta_enc).
-- Up Migration

alter table reports add column meta_enc bytea;

-- The operator console may read the ciphertext, not the plain values.
grant select (meta_enc) on reports to cva_admin;
alter table reports drop column snapshot_kind;
alter table reports drop column resolution;

-- Down Migration

alter table reports add column snapshot_kind text;
alter table reports add column resolution text;
grant select (snapshot_kind, resolution) on reports to cva_admin;
revoke select (meta_enc) on reports from cva_admin;
alter table reports drop column meta_enc;
