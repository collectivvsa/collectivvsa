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

create unique index organizer_key_reissues_live_uniq
  on organizer_key_reissues (initiative_id)
  where status in ('requested', 'approved');

create index organizer_key_reissues_initiative_idx
  on organizer_key_reissues (initiative_id, created_at);

grant select, insert, update on organizer_key_reissues to cva_api;

-- Down Migration

revoke select, insert, update on organizer_key_reissues from cva_api;
drop table organizer_key_reissues;
