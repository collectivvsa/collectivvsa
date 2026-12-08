-- Adds an operator's optional custom support avatar: one row per operator, holding the image bytes.
-- Up Migration
create table admin_support_avatars (
  admin_id   uuid primary key references admin_accounts(id) on delete cascade,
  mime_type  text not null,
  bytes      bytea not null,
  updated_at timestamptz not null default now()
);
-- The operator console may read and write these images, and so may the web server, which serves them
-- beside operator replies.
grant select, insert, update, delete on admin_support_avatars to cva_admin;
grant select, insert, update, delete on admin_support_avatars to cva_api;

-- Down Migration
drop table admin_support_avatars;
