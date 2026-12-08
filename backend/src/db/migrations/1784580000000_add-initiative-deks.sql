-- Creates a key table for production: one row per group key, stored encrypted under a master key held in a
-- cloud key service. Destroying a key sets its stored bytes to null.
-- Up Migration
create table initiative_deks (
  id           text primary key,
  wrapped_dek  bytea,
  created_at   timestamptz not null default now(),
  destroyed_at timestamptz
);

-- The web server may create and read keys, the notification sender may read them, and the closing process
-- may erase a key without being able to read it.
grant select, insert on initiative_deks to cva_api;
grant select on initiative_deks to cva_notification_worker;
grant select (id, destroyed_at), update (wrapped_dek, destroyed_at) on initiative_deks to cva_close_worker;

-- Down Migration
drop table initiative_deks;
