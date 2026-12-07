-- Up Migration

alter table participants add column username_sealed bytea;
alter table participants add column username_self bytea;
alter table participants add column username_hash_enc bytea;
grant select (username_sealed, username_self, username_hash_enc) on participants to cva_api;

-- Down Migration

revoke select (username_sealed, username_self, username_hash_enc) on participants from cva_api;
alter table participants drop column username_hash_enc;
alter table participants drop column username_self;
alter table participants drop column username_sealed;
