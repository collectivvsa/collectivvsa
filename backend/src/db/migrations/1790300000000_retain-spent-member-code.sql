-- Keeps a member's just-used recovery code for a short time, as its selector and argon2 hash, never the
-- code, so a recovery whose answer was lost can be retried.
-- Up Migration

alter table participants
  add column spent_recovery_selector text,
  add column spent_recovery_verifier_hash text,
  add column spent_recovery_at timestamptz;

create index participants_spent_recovery_selector_idx
  on participants (spent_recovery_selector)
  where spent_recovery_selector is not null;

-- Grants the web server read and change access to these columns. The notification sender and the closing
-- process get none.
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
