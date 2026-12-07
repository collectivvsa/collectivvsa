-- Up Migration

alter table participants
  add column spent_recovery_selector text,
  add column spent_recovery_verifier_hash text,
  add column spent_recovery_at timestamptz;

create index participants_spent_recovery_selector_idx
  on participants (spent_recovery_selector)
  where spent_recovery_selector is not null;

grant select (spent_recovery_selector, spent_recovery_verifier_hash, spent_recovery_at) on participants to cva_api;
grant update (spent_recovery_selector, spent_recovery_verifier_hash, spent_recovery_at) on participants to cva_api;

-- Down Migration

revoke select (spent_recovery_selector, spent_recovery_verifier_hash, spent_recovery_at) on participants from cva_api;
revoke update (spent_recovery_selector, spent_recovery_verifier_hash, spent_recovery_at) on participants from cva_api;

drop index if exists participants_spent_recovery_selector_idx;
alter table participants
  drop column spent_recovery_at,
  drop column spent_recovery_verifier_hash,
  drop column spent_recovery_selector;
