-- Up Migration

alter table initiatives add column strike_rescheduled_at timestamptz;

-- Down Migration

alter table initiatives drop column if exists strike_rescheduled_at;
