-- Up Migration

alter table participants
  add column read_report_threads_at timestamptz;

grant select (read_report_threads_at) on participants to cva_api;
grant insert (read_report_threads_at) on participants to cva_api;
grant update (read_report_threads_at) on participants to cva_api;

-- Down Migration

revoke select (read_report_threads_at) on participants from cva_api;
revoke insert (read_report_threads_at) on participants from cva_api;
revoke update (read_report_threads_at) on participants from cva_api;

alter table participants
  drop column read_report_threads_at;
