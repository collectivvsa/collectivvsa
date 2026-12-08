-- Adds the time the organizer asked to close the group. Placing a legal hold clears it.
-- Up Migration

alter table initiatives add column close_requested_at timestamptz;

-- Down Migration

alter table initiatives drop column if exists close_requested_at;
