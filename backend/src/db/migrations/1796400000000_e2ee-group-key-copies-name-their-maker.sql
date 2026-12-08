-- Requires each stored copy of the group key to be in a form a member's app can trust: a hand-over tagged
-- with an HMAC that only someone holding the invite words can make, or a member's own copy only their
-- private key opens.
-- Up Migration

alter table group_key_grants drop constraint group_key_grants_sealed_key_check;
alter table group_key_grants add constraint group_key_grants_sealed_key_check check (
  sealed_key ~ '^v2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$'
  or sealed_key ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
);

-- The invite words a newcomer entered, sealed to their own key so their app can check a hand-over on any
-- device. The server cannot open it.
alter table group_key_requests add column words_locked text not null
  check (words_locked ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');

-- Down Migration

alter table group_key_requests drop column words_locked;
alter table group_key_grants drop constraint group_key_grants_sealed_key_check;
alter table group_key_grants add constraint group_key_grants_sealed_key_check
  check (sealed_key ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$') not valid;
