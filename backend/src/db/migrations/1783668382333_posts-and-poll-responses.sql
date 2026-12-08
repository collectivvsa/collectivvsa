-- Creates the feed tables: posts (updates and polls) and poll answers.
-- Up Migration

-- One row per post in a group's feed.
create table posts (
  id            uuid primary key default gen_random_uuid(),
  initiative_id text not null references initiatives(id) on delete cascade,
  type          text not null check (type in ('update', 'poll')),
  content       text,
  question      text,
  options       jsonb,
  is_final      boolean not null default false,
  created_at    timestamptz not null default now()
);

-- One row per member's answer to a poll. A member has at most one answer per poll.
create table poll_responses (
  poll_id        uuid not null references posts(id) on delete cascade,
  participant_id uuid not null references participants(id) on delete cascade,
  option_value   text not null,
  responded_at   timestamptz not null default now(),
  primary key (poll_id, participant_id)
);

create index posts_initiative_id_created_at_idx on posts (initiative_id, created_at desc);

-- Down Migration

drop table poll_responses;
drop table posts;
