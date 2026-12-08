-- Adds a single-use recovery code for a member's password: a plain selector that finds the row and a
-- verifier stored only as an argon2 hash, plus a flag for whether the member confirmed saving the code.
-- Up Migration

alter table participants
  add column recovery_selector text,
  add column recovery_verifier_hash text,
  add column recovery_code_acknowledged boolean not null default false;

create unique index participants_recovery_selector_uniq
  on participants (recovery_selector)
  where recovery_selector is not null;

-- The web server may read and write these columns. The notification sender and the operator console are
-- given no access.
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
