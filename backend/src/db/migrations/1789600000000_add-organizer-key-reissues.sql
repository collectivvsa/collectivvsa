-- Adds requests by co-organizers to take over a group whose organizer cannot sign in: one row per request,
-- with who asked, who approved, its status and when the waiting period ends.
-- Up Migration

create table organizer_key_reissues (
  id            uuid primary key default gen_random_uuid(),
  initiative_id text not null references initiatives(id) on delete cascade,
  requested_by_participant_id uuid not null references participants(id) on delete cascade,
  approved_by_participant_id  uuid references participants(id) on delete set null,
  status        text not null default 'requested'
    check (status in ('requested', 'approved', 'cancelled', 'claimed')),
  eligible_at   timestamptz,
  frozen_at     timestamptz,
  cancelled_by_participant_id uuid references participants(id) on delete set null,
  decided_at    timestamptz,
  created_at    timestamptz not null default now()
);

-- At most one open request per group.
create unique index organizer_key_reissues_live_uniq
  on organizer_key_reissues (initiative_id)
  where status in ('requested', 'approved');

create index organizer_key_reissues_initiative_idx
  on organizer_key_reissues (initiative_id, created_at);

-- The web server may read, add and change requests, but not delete them. The operator console is given no
-- access.
grant select, insert, update on organizer_key_reissues to cva_api;

-- Down Migration

revoke select, insert, update on organizer_key_reissues from cva_api;
drop table organizer_key_reissues;
