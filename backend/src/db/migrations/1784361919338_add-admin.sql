-- Up Migration

create table admin_accounts (
  id               uuid primary key default gen_random_uuid(),
  username         text not null unique,
  password_hash    text not null,
  totp_secret_enc  bytea not null,
  totp_enrolled_at timestamptz not null default now(),
  failed_attempts  integer not null default 0,
  locked_until     timestamptz,
  last_login_at    timestamptz,
  created_at       timestamptz not null default now()
);

create table admin_refresh_tokens (
  id          uuid primary key default gen_random_uuid(),
  admin_id    uuid not null references admin_accounts(id) on delete cascade,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  revoked_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index admin_refresh_tokens_admin_id_idx on admin_refresh_tokens(admin_id);

create table admin_access_log (
  id        uuid primary key default gen_random_uuid(),
  admin_id  uuid references admin_accounts(id) on delete set null,
  route     text not null,
  status    integer not null,
  at        timestamptz not null default now()
);

select cva_create_dev_role_or_raise('cva_admin', 'cva_admin_dev_password');

do $$
begin
  execute format('grant connect on database %I to cva_admin', current_database());
end
$$;

grant usage on schema public to cva_admin;

grant select, insert, update, delete on admin_accounts to cva_admin;
grant select, insert, update, delete on admin_refresh_tokens to cva_admin;
grant select, insert on admin_access_log to cva_admin;

grant select (status, verification_method, industry, has_existing_union,
              union_drive_started_at, created_at, last_organizer_activity_at,
              strike_date, meeting_date) on initiatives to cva_admin;
grant select (initiative_id, joined_at, notify_method, checked_in_at) on participants to cva_admin;
grant select (id, initiative_id, type) on posts to cva_admin;
grant select (initiative_id) on strike_commitments to cva_admin;
grant select (initiative_id) on meeting_commitments to cva_admin;
grant select (initiative_id) on authorization_pledges to cva_admin;

grant select, insert, update, delete on admin_accounts to cva_api;
grant select, insert, update, delete on admin_refresh_tokens to cva_api;
grant select, insert on admin_access_log to cva_api;

-- Down Migration

revoke all privileges on all tables in schema public from cva_admin;
revoke all privileges on all sequences in schema public from cva_admin;
revoke usage on schema public from cva_admin;
do $$
begin
  execute format('revoke all privileges on database %I from cva_admin', current_database());
end
$$;
drop role if exists cva_admin;

drop table if exists admin_access_log;
drop table if exists admin_refresh_tokens;
drop table if exists admin_accounts;
