-- Adds post files: one row per post with an attached PDF, holding its display name, size and bytes. They
-- are kept in the database, so they are deleted with their post and with the group.
-- Up Migration

create table post_files (
  post_id    uuid primary key references posts(id) on delete cascade,
  file_name  text not null,
  byte_size  integer not null,
  bytes      bytea not null,
  created_at timestamptz not null default now()
);

-- The web server may read, add and delete files, but not change one.
grant select, insert, delete on post_files to cva_api;

-- Down Migration

revoke all privileges on post_files from cva_api;
drop table post_files;
