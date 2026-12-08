-- Hash-chains the legal-request log and makes it append-only: each row gets a sequence number and hashes,
-- and a trigger rejects every update and delete.
-- Up Migration
-- Each new row stores the previous row's hash and its own SHA-256 hash over its fields and that link,
-- computed by the legal-request tools.
alter table lawful_access_log add column seq bigint generated always as identity;
alter table lawful_access_log add column prev_hash text;
alter table lawful_access_log add column entry_hash text;

-- Rejects any update or delete of a log row.
create or replace function lawful_access_log_reject_mutation() returns trigger language plpgsql as $$
begin
  raise exception 'lawful_access_log is an append-only tamper-evident audit log; % is not permitted', tg_op;
end;
$$;
create trigger lawful_access_log_append_only
  before update or delete on lawful_access_log
  for each row execute function lawful_access_log_reject_mutation();

-- Down Migration
drop trigger if exists lawful_access_log_append_only on lawful_access_log;
drop function if exists lawful_access_log_reject_mutation();
alter table lawful_access_log drop column entry_hash;
alter table lawful_access_log drop column prev_hash;
alter table lawful_access_log drop column seq;
