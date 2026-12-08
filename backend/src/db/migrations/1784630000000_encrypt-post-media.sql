-- Replaces the stored bytes of post images and files with ciphertext under the group's content key
-- (bytes_enc).
-- Up Migration
alter table post_images add column bytes_enc bytea;
alter table post_images drop column bytes;
alter table post_files add column bytes_enc bytea;
alter table post_files drop column bytes;

-- Down Migration
alter table post_images add column bytes bytea;
alter table post_images drop column bytes_enc;
alter table post_files add column bytes bytea;
alter table post_files drop column bytes_enc;
