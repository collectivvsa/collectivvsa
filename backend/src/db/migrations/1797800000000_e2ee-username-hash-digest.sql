-- Up Migration

alter table participants add column username_hash_digest text;
alter table participants add constraint participants_initiative_id_username_hash_digest_key
  unique (initiative_id, username_hash_digest);
grant select (username_hash_digest) on participants to cva_api;

-- Down Migration

revoke select (username_hash_digest) on participants from cva_api;
alter table participants drop constraint participants_initiative_id_username_hash_digest_key;
alter table participants drop column username_hash_digest;
