-- Drops a group's plain sign-in method, industry and union columns, whose values the app keeps in the
-- group's encrypted details, and adds platform-wide counters for the operator's statistics in their place.
-- Up Migration

-- One row per counted value, such as an industry, with a running count. Linked to no group or member.
create table initiative_metric_counters (
  dimension text   not null,
  key       text   not null,
  count     bigint not null default 0,
  primary key (dimension, key)
);
-- The web server may read, add and change counters. The operator console may only read them.
grant select, insert, update on initiative_metric_counters to cva_api;
grant select on initiative_metric_counters to cva_admin;

alter table initiatives drop column verification_method;
alter table initiatives drop column industry;
alter table initiatives drop column has_existing_union;
alter table initiatives drop column union_drive_started_at;

-- Down Migration
alter table initiatives add column verification_method text not null default 'email_code'
  check (verification_method in ('sso_google', 'sso_microsoft', 'email_code'));
alter table initiatives alter column verification_method drop default;
alter table initiatives add column industry text;
alter table initiatives add column has_existing_union boolean not null default false;
alter table initiatives add column union_drive_started_at timestamptz;
grant select (verification_method, industry, has_existing_union, union_drive_started_at) on initiatives to cva_admin;
revoke all privileges on initiative_metric_counters from cva_api;
revoke all privileges on initiative_metric_counters from cva_admin;
drop table if exists initiative_metric_counters;
