-- Adds an optional display name that the organizer may choose to show on their posts.
-- Up Migration

alter table initiatives add column organizer_username text;

-- Down Migration

alter table initiatives drop column organizer_username;
