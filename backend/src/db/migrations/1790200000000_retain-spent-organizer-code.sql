-- Keeps an organizer's just-used recovery code for a short time, as its selector and argon2 hash, never
-- the code, so a recovery whose answer was lost can be retried.
-- Up Migration

alter table organizer_credentials
  add column spent_recovery_selector text,
  add column spent_recovery_verifier_hash text,
  add column spent_recovery_at timestamptz;

create index organizer_credentials_spent_recovery_selector_idx
  on organizer_credentials (spent_recovery_selector)
  where spent_recovery_selector is not null;

-- Down Migration

drop index if exists organizer_credentials_spent_recovery_selector_idx;
alter table organizer_credentials
  drop column spent_recovery_at,
  drop column spent_recovery_verifier_hash,
  drop column spent_recovery_selector;
