-- Replaces a member's plain username with ciphertext under the group's content key (username_enc) and a
-- keyed index that keeps usernames unique within the group (username_digest).
-- Up Migration

-- The index is an HMAC-SHA-256 of the lowercased username, keyed by an HKDF subkey of the group's content
-- key, so it can be checked only while that key exists.
alter table participants add column username_enc    bytea;
alter table participants add column username_digest text;

-- Stops the migration if any member rows exist, since plain usernames cannot be encrypted in SQL.
do $$
begin
  if exists (select 1 from participants) then
    raise exception
      'refusing to drop participants.username: % row(s) present and the ciphertext cannot be back-filled in SQL. Back-fill username_enc/username_digest through the key manager first (expand/backfill/contract).',
      (select count(*) from participants);
  end if;
end $$;

alter table participants drop constraint participants_initiative_id_username_lower_key;
alter table participants drop column username_lower;
alter table participants drop column username;

-- The database keeps a username unique within its group, through the index.
alter table participants add constraint participants_initiative_id_username_digest_key
  unique (initiative_id, username_digest);

-- Grants the web server read access to the two new columns.
grant select (username_enc, username_digest) on participants to cva_api;

-- Down Migration

revoke select (username_enc, username_digest) on participants from cva_api;
alter table participants drop constraint participants_initiative_id_username_digest_key;

alter table participants add column username text;
alter table participants add column username_lower text generated always as (lower(username)) stored;
alter table participants add constraint participants_initiative_id_username_lower_key
  unique (initiative_id, username_lower);
grant select (username, username_lower) on participants to cva_api;

alter table participants drop column username_digest;
alter table participants drop column username_enc;
