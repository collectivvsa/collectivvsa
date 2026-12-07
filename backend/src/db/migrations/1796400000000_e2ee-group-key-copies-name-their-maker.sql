-- Up Migration

alter table group_key_grants drop constraint group_key_grants_sealed_key_check;
alter table group_key_grants add constraint group_key_grants_sealed_key_check check (
  sealed_key ~ '^v2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$'
  or sealed_key ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
);

alter table group_key_requests add column words_locked text not null
  check (words_locked ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');

-- Down Migration

alter table group_key_requests drop column words_locked;
alter table group_key_grants drop constraint group_key_grants_sealed_key_check;
alter table group_key_grants add constraint group_key_grants_sealed_key_check
  check (sealed_key ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$') not valid;
