-- Creates the legal-request log: one row per export of a group's data for a legal request, with the case
-- reference, who ran it, record counts and a SHA-256 hash of the archive.
-- Up Migration
-- No grant is given to the web server or the operator console. The log has no link to the groups table, so
-- its rows outlast the group.
create table lawful_access_log (
  id             uuid primary key default gen_random_uuid(),
  initiative_id  text not null,
  case_ref       text not null,
  run_by         text not null,
  generated_at   timestamptz not null,
  record_counts  jsonb not null,
  payload_sha256 text not null,
  created_at     timestamptz not null default now()
);
create index lawful_access_log_initiative_idx on lawful_access_log (initiative_id, created_at desc);

-- Down Migration
drop table lawful_access_log;
