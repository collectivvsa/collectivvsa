-- Up Migration

create table room_meeting_answers (
  post_id uuid not null references posts (id) on delete cascade,
  initiative_id text not null references initiatives (id) on delete cascade,
  participant_id uuid not null references participants (id) on delete cascade,
  answer text not null check (answer in ('yes', 'no')),
  answered_at timestamptz not null default now(),
  primary key (post_id, participant_id)
);
create index room_meeting_answers_initiative_idx on room_meeting_answers (initiative_id);

grant select, insert, delete on room_meeting_answers to cva_api;
grant update (answer, answered_at) on room_meeting_answers to cva_api;

create trigger cva_hold_guard before insert or delete or update on room_meeting_answers
  for each row execute function cva_reject_write_under_legal_hold();

-- Down Migration

drop table room_meeting_answers;
