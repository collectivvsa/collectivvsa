-- Up Migration

alter table initiatives add column organizer_username text;

-- Down Migration

alter table initiatives drop column organizer_username;
