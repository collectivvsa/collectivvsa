-- Adds the time of the organizer's last activity in the group. The closing process uses it to delete
-- groups left inactive.
-- Up Migration

alter table initiatives add column last_organizer_activity_at timestamptz not null default now();

-- Down Migration

alter table initiatives drop column last_organizer_activity_at;
