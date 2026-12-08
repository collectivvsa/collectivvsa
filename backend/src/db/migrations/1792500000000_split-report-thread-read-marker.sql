-- Adds when a member last read the follow-up questions about their reports, so that section's unread badge
-- is kept apart from their own support thread's. A plain timestamp.
-- Up Migration

alter table participants
  add column read_report_threads_at timestamptz;

-- Only the web server may read, add or change it. The operator console and the notification sender cannot.
grant select (read_report_threads_at) on participants to cva_api;
grant insert (read_report_threads_at) on participants to cva_api;
grant update (read_report_threads_at) on participants to cva_api;

-- Down Migration

revoke select (read_report_threads_at) on participants from cva_api;
revoke insert (read_report_threads_at) on participants from cva_api;
revoke update (read_report_threads_at) on participants from cva_api;

alter table participants
  drop column read_report_threads_at;
