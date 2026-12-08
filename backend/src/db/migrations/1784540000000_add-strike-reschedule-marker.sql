-- Adds the time a scheduled strike was last changed, so members who committed before the change can be
-- told about it.
-- Up Migration

alter table initiatives add column strike_rescheduled_at timestamptz;

-- Down Migration

alter table initiatives drop column if exists strike_rescheduled_at;
