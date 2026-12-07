-- Up Migration

alter table initiatives add column union_drive_started_at timestamptz;

-- Down Migration

alter table initiatives drop column union_drive_started_at;
