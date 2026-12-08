-- Adds the time the organizer started the union drive. Null means it has not started.
-- Up Migration

alter table initiatives add column union_drive_started_at timestamptz;

-- Down Migration

alter table initiatives drop column union_drive_started_at;
