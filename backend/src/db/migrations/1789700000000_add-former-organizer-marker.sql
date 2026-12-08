-- Adds former_organizer_at, the time a member stopped being the organizer, and allows such a row to have
-- no password or identity fingerprint.
-- Up Migration

alter table participants add column former_organizer_at timestamptz;

alter table participants drop constraint participants_member_requires_login;
alter table participants add constraint participants_member_requires_login
  check (is_organizer or former_organizer_at is not null or password_hash is not null);

alter table participants drop constraint participants_member_requires_identity;
alter table participants add constraint participants_member_requires_identity
  check (is_organizer or former_organizer_at is not null or identity_digest is not null);

-- Grants the web server read access to the new column.
grant select (former_organizer_at) on participants to cva_api;

-- Down Migration

revoke select (former_organizer_at) on participants from cva_api;

alter table participants drop constraint participants_member_requires_identity;
alter table participants drop constraint participants_member_requires_login;

delete from participants where former_organizer_at is not null and password_hash is null;

alter table participants add constraint participants_member_requires_login
  check (is_organizer or password_hash is not null);
alter table participants add constraint participants_member_requires_identity
  check (is_organizer or identity_digest is not null);

alter table participants drop column former_organizer_at;
