-- Adds an attempt id to the legal-request log, linking an export's start row to its completion row so an
-- unfinished export can be found.
-- Up Migration

alter table lawful_access_log add column attempt_id uuid;
create index lawful_access_log_attempt_idx on lawful_access_log (attempt_id) where attempt_id is not null;

-- Down Migration
drop index if exists lawful_access_log_attempt_idx;
alter table lawful_access_log drop column attempt_id;
