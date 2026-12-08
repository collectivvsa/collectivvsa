-- Adds a third report status, escalated, for reports the operator is still following up.
-- Up Migration

alter table reports drop constraint reports_status_check;
alter table reports add constraint reports_status_check check (status in ('open', 'resolved', 'escalated'));

-- Down Migration

update reports set status = 'open' where status = 'escalated';
alter table reports drop constraint reports_status_check;
alter table reports add constraint reports_status_check check (status in ('open', 'resolved'));
