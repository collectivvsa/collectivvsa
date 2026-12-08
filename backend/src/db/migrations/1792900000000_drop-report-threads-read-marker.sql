-- Removes the member-wide read marker for report threads, with the values it held. How far a member has
-- read is kept per report thread.
-- Up Migration

alter table participants
  drop column read_report_threads_at;

-- Down Migration

alter table participants
  add column read_report_threads_at timestamptz;

grant select (read_report_threads_at) on participants to cva_api;
grant insert (read_report_threads_at) on participants to cva_api;
grant update (read_report_threads_at) on participants to cva_api;
