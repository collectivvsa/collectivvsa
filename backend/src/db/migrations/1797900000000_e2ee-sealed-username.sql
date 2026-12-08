-- Adds two copies of a member's display name sealed in their own browser, and the name's hash, so readers'
-- apps can check a sealed name. The readable name stays as well, under the group's content key.
-- Up Migration

-- username_sealed opens with the group key, username_self only with the member's private key, and both are
-- also wrapped under the content key. username_hash_enc is the name's hash under the content key.
alter table participants add column username_sealed bytea;
alter table participants add column username_self bytea;
alter table participants add column username_hash_enc bytea;
-- Only the web server may read them.
grant select (username_sealed, username_self, username_hash_enc) on participants to cva_api;

-- Down Migration

revoke select (username_sealed, username_self, username_hash_enc) on participants from cva_api;
alter table participants drop column username_hash_enc;
alter table participants drop column username_self;
alter table participants drop column username_sealed;
