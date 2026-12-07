-- Up Migration

create table verified_events (
  initiative_id text not null references initiatives (id) on delete cascade,
  kind text not null check (kind in ('meeting', 'strike', 'test')),
  event_enc bytea not null,
  created_at timestamptz not null default now(),
  primary key (initiative_id, kind)
);

grant select, insert, delete on verified_events to cva_api;
grant update (event_enc) on verified_events to cva_api;

create trigger cva_hold_guard before insert or delete or update on verified_events
  for each row execute function cva_reject_write_under_legal_hold();

create table verified_event_answers (
  initiative_id text not null,
  kind text not null,
  participant_id uuid not null references participants (id) on delete cascade,
  committed_from timestamptz,
  took_part_from timestamptz,
  primary key (initiative_id, kind, participant_id),
  foreign key (initiative_id, kind) references verified_events (initiative_id, kind) on delete cascade
);
create index verified_event_answers_participant_idx on verified_event_answers (participant_id);

grant select, insert, delete on verified_event_answers to cva_api;
grant update (committed_from, took_part_from) on verified_event_answers to cva_api;

create trigger cva_hold_guard before insert or delete or update on verified_event_answers
  for each row execute function cva_reject_write_under_legal_hold();

-- Down Migration

drop table verified_event_answers;
drop table verified_events;
