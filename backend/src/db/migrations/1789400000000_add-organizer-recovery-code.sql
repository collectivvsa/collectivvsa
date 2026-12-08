-- Adds a single-use recovery code for an organizer's login key, with the same plain selector and
-- argon2-hashed verifier. The web server reaches it through its table-wide grant, the operator console has
-- none.
-- Up Migration

alter table organizer_credentials
  add column recovery_selector text,
  add column recovery_verifier_hash text;

create unique index organizer_credentials_recovery_selector_uniq
  on organizer_credentials (recovery_selector)
  where recovery_selector is not null;

-- Down Migration

drop index if exists organizer_credentials_recovery_selector_uniq;

alter table organizer_credentials
  drop column recovery_verifier_hash,
  drop column recovery_selector;
