-- Up Migration

create table group_key_epochs (
  initiative_id text not null references initiatives(id) on delete cascade,
  epoch integer not null check (epoch >= 1),
  invite_secret_locked text not null check (invite_secret_locked ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  created_by_participant_id uuid references participants(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (initiative_id, epoch)
);

create table group_key_grants (
  initiative_id text not null,
  epoch integer not null,
  participant_id uuid not null references participants(id) on delete cascade,
  public_key text not null,
  sealed_key text not null check (sealed_key ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  granted_by_participant_id uuid references participants(id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (initiative_id, epoch, participant_id),
  foreign key (initiative_id, epoch) references group_key_epochs (initiative_id, epoch) on delete cascade
);
create index group_key_grants_participant_idx on group_key_grants (participant_id);

create table group_key_requests (
  id uuid primary key default gen_random_uuid(),
  initiative_id text not null references initiatives(id) on delete cascade,
  participant_id uuid not null references participants(id) on delete cascade,
  public_key text not null,
  proof text not null check (proof ~ '^[A-Za-z0-9_-]{43}$'),
  status text not null default 'waiting' check (status in ('waiting', 'granted', 'refused')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  constraint group_key_requests_decided check ((status = 'waiting') = (decided_at is null))
);
create unique index group_key_requests_one_waiting on group_key_requests (participant_id) where status = 'waiting';
create index group_key_requests_initiative_idx on group_key_requests (initiative_id, created_at);

grant select, insert, update, delete on group_key_epochs to cva_api;
grant select, insert, update, delete on group_key_grants to cva_api;
grant select, insert, update, delete on group_key_requests to cva_api;

-- Down Migration

drop table group_key_requests;
drop table group_key_grants;
drop table group_key_epochs;
