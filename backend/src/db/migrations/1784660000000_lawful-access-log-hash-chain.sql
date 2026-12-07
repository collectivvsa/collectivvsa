-- Up Migration
alter table lawful_access_log add column seq bigint generated always as identity;
alter table lawful_access_log add column prev_hash text;
alter table lawful_access_log add column entry_hash text;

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
