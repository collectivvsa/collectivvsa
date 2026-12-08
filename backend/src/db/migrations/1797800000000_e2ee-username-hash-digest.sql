-- Lets a member sign in with a hash of their username made in the browser, so the typed name is not sent.
-- Adds an HMAC of that hash under a key derived from the group's content key, unique within the group.
-- Up Migration

alter table participants add column username_hash_digest text;
alter table participants add constraint participants_initiative_id_username_hash_digest_key
  unique (initiative_id, username_hash_digest);
-- Only the web server may read it.
grant select (username_hash_digest) on participants to cva_api;

-- Down Migration

revoke select (username_hash_digest) on participants from cva_api;
alter table participants drop constraint participants_initiative_id_username_hash_digest_key;
alter table participants drop column username_hash_digest;
