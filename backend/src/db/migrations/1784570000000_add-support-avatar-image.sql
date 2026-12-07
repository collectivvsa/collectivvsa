-- Up Migration
create table admin_support_avatars (
  admin_id   uuid primary key references admin_accounts(id) on delete cascade,
  mime_type  text not null,
  bytes      bytea not null,
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on admin_support_avatars to cva_admin;
grant select, insert, update, delete on admin_support_avatars to cva_api;

-- Down Migration
drop table admin_support_avatars;
