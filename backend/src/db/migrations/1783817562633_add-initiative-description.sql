-- Adds an optional description of the group, written by the organizer.
-- Up Migration

alter table initiatives add column description text;

-- Down Migration

alter table initiatives drop column description;