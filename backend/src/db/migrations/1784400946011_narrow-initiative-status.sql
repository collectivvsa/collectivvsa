-- Limits a group's status to gathering or strike scheduled, and removes the unused closed_at column.
-- Up Migration

update initiatives set status = 'gathering' where status not in ('gathering', 'strike_scheduled');

alter table initiatives drop constraint if exists initiatives_status_check;
alter table initiatives add constraint initiatives_status_check
  check (status in ('gathering', 'strike_scheduled'));

alter table initiatives drop column if exists closed_at;

-- Down Migration

alter table initiatives add column closed_at timestamptz;
alter table initiatives drop constraint if exists initiatives_status_check;
alter table initiatives add constraint initiatives_status_check
  check (status in ('gathering', 'strike_scheduled', 'completed_strike', 'cancelled'));
