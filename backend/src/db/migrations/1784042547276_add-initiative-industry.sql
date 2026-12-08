-- Adds the group's industry category, chosen by the organizer.
-- Up Migration

alter table initiatives add column industry text;

-- Down Migration

alter table initiatives drop column industry;
