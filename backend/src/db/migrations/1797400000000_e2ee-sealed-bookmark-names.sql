-- Adds whether a bookmark's name was sealed in the browser with its channel's key: the group key, the room
-- key or the Verified chat's key. The stored name is also encrypted under the group's content key.
-- Up Migration

alter table post_bookmarks add column name_sealed boolean not null default false;

-- Down Migration

alter table post_bookmarks drop column if exists name_sealed;
