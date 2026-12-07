-- Up Migration

alter table participants
  add column recovery_selector text,
  add column recovery_verifier_hash text,
  add column recovery_code_acknowledged boolean not null default false;

create unique index participants_recovery_selector_uniq
  on participants (recovery_selector)
  where recovery_selector is not null;

grant select (recovery_selector, recovery_verifier_hash, recovery_code_acknowledged) on participants to cva_api;
grant insert (recovery_selector, recovery_verifier_hash, recovery_code_acknowledged) on participants to cva_api;
grant update (recovery_selector, recovery_verifier_hash, recovery_code_acknowledged) on participants to cva_api;

-- Down Migration

revoke select (recovery_selector, recovery_verifier_hash, recovery_code_acknowledged) on participants from cva_api;
revoke insert (recovery_selector, recovery_verifier_hash, recovery_code_acknowledged) on participants from cva_api;
revoke update (recovery_selector, recovery_verifier_hash, recovery_code_acknowledged) on participants from cva_api;

drop index if exists participants_recovery_selector_uniq;

alter table participants
  drop column recovery_selector,
  drop column recovery_verifier_hash,
  drop column recovery_code_acknowledged;
