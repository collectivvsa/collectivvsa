-- Up Migration

alter table participants add column operator_muted boolean not null default false;
grant select (operator_muted) on participants to cva_api;

alter table initiatives add column frozen boolean not null default false;

-- Down Migration

alter table initiatives drop column if exists frozen;
revoke select (operator_muted) on participants from cva_api;
alter table participants drop column if exists operator_muted;
