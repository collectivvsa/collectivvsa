-- Adds a flag that marks a bookmark as high priority.
-- Up Migration
alter table post_bookmarks add column high_priority boolean not null default false;

-- Down Migration
alter table post_bookmarks drop column if exists high_priority;
