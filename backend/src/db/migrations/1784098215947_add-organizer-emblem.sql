-- Up Migration

alter table initiatives add column organizer_emblem text;

-- Down Migration

alter table initiatives drop column organizer_emblem;
