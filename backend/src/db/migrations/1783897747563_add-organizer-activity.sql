-- Up Migration

alter table initiatives add column last_organizer_activity_at timestamptz not null default now();

-- Down Migration

alter table initiatives drop column last_organizer_activity_at;
