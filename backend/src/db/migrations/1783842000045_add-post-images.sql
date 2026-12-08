-- Adds post images: one row per post that carries an image, holding the image bytes. They are kept in the
-- database, so they are deleted with their post and with the group.
-- Up Migration

create table post_images (
  post_id    uuid primary key references posts(id) on delete cascade,
  mime_type  text not null,
  bytes      bytea not null,
  created_at timestamptz not null default now()
);

-- The web server may read, add and delete images, but not change one.
grant select, insert, delete on post_images to cva_api;

-- Down Migration

revoke all privileges on post_images from cva_api;
drop table post_images;
