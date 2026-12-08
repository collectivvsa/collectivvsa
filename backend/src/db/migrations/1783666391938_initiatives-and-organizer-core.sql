-- Creates the core tables: groups, organizer login keys, and sign-in sessions.
-- Up Migration

-- One row per group: its title, employer email domain, sign-in method and status, and a reference to its
-- key, which is held outside this table. The check-in code is stored only as an argon2 hash.
create table initiatives (
  id                  text primary key,
  title               text not null,
  domain              text not null,
  verification_method text not null check (verification_method in
                        ('sso_google', 'sso_microsoft', 'email_code')),
  entra_tenant_id     text,
  status              text not null default 'gathering' check (status in
                        ('gathering', 'strike_scheduled', 'completed_strike', 'cancelled')),
  strike_date         timestamptz,
  kms_dek_id          text not null,
  checkin_active      boolean not null default false,
  checkin_code_hash   text,
  checkin_started_at  timestamptz,
  created_at          timestamptz not null default now(),
  closed_at           timestamptz
);

-- One row per organizer login key, stored only as an argon2id hash.
create table organizer_credentials (
  id            uuid primary key default gen_random_uuid(),
  initiative_id text not null references initiatives(id) on delete cascade,
  key_hash      text not null,
  created_at    timestamptz not null default now(),
  revoked_at    timestamptz
);

-- One row per sign-in session of an organizer or a member. The session token is stored only as a SHA-256
-- hash.
create table refresh_tokens (
  id            uuid primary key default gen_random_uuid(),
  initiative_id text not null references initiatives(id) on delete cascade,
  subject_type  text not null check (subject_type in ('organizer', 'participant')),
  subject_id    uuid not null,
  token_hash    text not null,
  expires_at    timestamptz not null,
  revoked_at    timestamptz,
  created_at    timestamptz not null default now()
);

create index refresh_tokens_token_hash_idx on refresh_tokens (token_hash);
create index refresh_tokens_subject_idx on refresh_tokens (subject_type, subject_id);

-- Down Migration

drop table refresh_tokens;
drop table organizer_credentials;
drop table initiatives;
