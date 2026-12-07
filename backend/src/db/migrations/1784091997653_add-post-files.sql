-- Up Migration

create table post_files (
  post_id    uuid primary key references posts(id) on delete cascade,
  file_name  text not null,
  byte_size  integer not null,
  bytes      bytea not null,
  created_at timestamptz not null default now()
);

grant select, insert, delete on post_files to cva_api;

-- Down Migration

revoke all privileges on post_files from cva_api;
drop table post_files;
