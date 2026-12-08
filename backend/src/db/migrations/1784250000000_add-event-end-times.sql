-- Adds optional end times for a scheduled strike and a scheduled meeting.
-- Up Migration

alter table initiatives add column strike_end  timestamptz;
alter table initiatives add column meeting_end timestamptz;

-- Down Migration

alter table initiatives drop column meeting_end;
alter table initiatives drop column strike_end;
