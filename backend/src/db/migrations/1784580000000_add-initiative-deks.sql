-- Up Migration
create table initiative_deks (
  id           text primary key,
  wrapped_dek  bytea,
  created_at   timestamptz not null default now(),
  destroyed_at timestamptz
);

grant select, insert on initiative_deks to cva_api;
grant select on initiative_deks to cva_notification_worker;
grant select (id, destroyed_at), update (wrapped_dek, destroyed_at) on initiative_deks to cva_close_worker;

-- Down Migration
drop table initiative_deks;
