-- Creates the members table: one row per member of a group, under a username, with an argon2id password
-- hash and an identity fingerprint in place of an email address. The contact for notifications is stored
-- encrypted.
-- Up Migration

create table participants (
  id               uuid primary key default gen_random_uuid(),
  initiative_id    text not null references initiatives(id) on delete cascade,
  username          text not null,
  username_lower    text generated always as (lower(username)) stored,
  password_hash    text not null,
  identity_digest  text not null,
  identity_method  text not null check (identity_method in
                     ('sso_google', 'sso_microsoft', 'email_code')),
  notify_method    text not null default 'none' check (notify_method in ('none', 'email', 'phone')),
  notify_value_enc bytea,
  joined_at        timestamptz not null default now(),
  checked_in_at    timestamptz,
  unique (initiative_id, identity_digest),
  unique (initiative_id, username_lower)
);

-- Down Migration

drop table participants;
