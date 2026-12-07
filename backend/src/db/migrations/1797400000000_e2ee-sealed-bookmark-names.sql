-- Up Migration

alter table post_bookmarks add column name_sealed boolean not null default false;

-- Down Migration

alter table post_bookmarks drop column if exists name_sealed;
