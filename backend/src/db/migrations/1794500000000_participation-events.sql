-- Up Migration

create table participation_events (
  id uuid primary key default gen_random_uuid(),
  initiative_id text not null references initiatives (id) on delete cascade,
  created_at timestamptz not null default now(),
  entry_enc bytea not null
);
create index participation_events_initiative_idx on participation_events (initiative_id, created_at);

grant select, insert on participation_events to cva_api;

create trigger cva_hold_guard before insert or delete or update on participation_events
  for each row execute function cva_reject_write_under_legal_hold();

-- Down Migration

drop table participation_events;
