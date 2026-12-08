-- Adds a trigger that rejects emptying the legal-request log with TRUNCATE, which the row triggers do not
-- cover.
-- Up Migration
create trigger lawful_access_log_no_truncate
  before truncate on lawful_access_log
  for each statement execute function lawful_access_log_reject_mutation();

-- Down Migration
drop trigger if exists lawful_access_log_no_truncate on lawful_access_log;
