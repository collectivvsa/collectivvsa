-- Adds a meeting, a strike and a structure test that the organizing team schedules only for itself and
-- the members it verified in person, at most one of each per group, and the members' answers to them.
-- Up Migration

-- The whole event is one value encrypted under the group's content key. Only its kind and creation time
-- are plain. Deleted when it is completed or cancelled, and with the group.
create table verified_events (
  initiative_id text not null references initiatives (id) on delete cascade,
  kind text not null check (kind in ('meeting', 'strike', 'test')),
  event_enc bytea not null,
  created_at timestamptz not null default now(),
  primary key (initiative_id, kind)
);

-- Only the web server may read and write events, and under a legal hold neither it nor the closing process
-- may change them.
grant select, insert, delete on verified_events to cva_api;
grant update (event_enc) on verified_events to cva_api;

create trigger cva_hold_guard before insert or delete or update on verified_events
  for each row execute function cva_reject_write_under_legal_hold();

-- A member's commitment and, for a structure test, that they took part, each as a plain time from which
-- it counts, rounded up to five minutes. Deleted with the event and when the member leaves.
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

-- Only the web server may read and write answers, and under a legal hold neither it nor the closing
-- process may change them.
grant select, insert, delete on verified_event_answers to cva_api;
grant update (committed_from, took_part_from) on verified_event_answers to cva_api;

create trigger cva_hold_guard before insert or delete or update on verified_event_answers
  for each row execute function cva_reject_write_under_legal_hold();

-- Down Migration

drop table verified_event_answers;
drop table verified_events;
