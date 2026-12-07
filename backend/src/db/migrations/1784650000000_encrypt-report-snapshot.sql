-- Up Migration
alter table reports add column snapshot_body_enc bytea;
alter table reports drop column snapshot_body;

grant select (snapshot_body_enc) on reports to cva_admin;

-- Down Migration
alter table reports add column snapshot_body text not null default '';
alter table reports alter column snapshot_body drop default;
grant select (snapshot_body) on reports to cva_admin;
alter table reports drop column snapshot_body_enc;
