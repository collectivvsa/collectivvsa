-- Up Migration

create table post_images (
  post_id    uuid primary key references posts(id) on delete cascade,
  mime_type  text not null,
  bytes      bytea not null,
  created_at timestamptz not null default now()
);

grant select, insert, delete on post_images to cva_api;

-- Down Migration

revoke all privileges on post_images from cva_api;
drop table post_images;
