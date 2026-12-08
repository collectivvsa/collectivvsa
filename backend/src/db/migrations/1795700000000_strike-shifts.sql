-- Adds shifts for a scheduled strike and members' sign-ups to them, so everyone who can see the strike can
-- see a total for each shift.
-- Up Migration

-- One row per shift, for the group's strike or the verified-only one. Its times and note are one value
-- encrypted under the group's content key.
create table strike_shifts (
  id uuid primary key default gen_random_uuid(),
  initiative_id text not null references initiatives (id) on delete cascade,
  scope text not null check (scope in ('group', 'verified')),
  shift_enc bytea not null,
  created_at timestamptz not null default now()
);
create index strike_shifts_initiative_idx on strike_shifts (initiative_id, scope);

-- Only the web server may read, add and delete shifts, and under a legal hold neither it nor the closing
-- process may change them.
grant select, insert, delete on strike_shifts to cva_api;

create trigger cva_hold_guard before insert or delete or update on strike_shifts
  for each row execute function cva_reject_write_under_legal_hold();

-- One row per member per shift, with when they signed up, in plain form. Deleted with the shift, when the
-- member withdraws or leaves, and with the group.
create table strike_shift_signups (
  shift_id uuid not null references strike_shifts (id) on delete cascade,
  initiative_id text not null references initiatives (id) on delete cascade,
  participant_id uuid not null references participants (id) on delete cascade,
  signed_up_at timestamptz not null default now(),
  primary key (shift_id, participant_id)
);
create index strike_shift_signups_participant_idx on strike_shift_signups (participant_id);
create index strike_shift_signups_initiative_idx on strike_shift_signups (initiative_id);

-- Only the web server may read, add and delete sign-ups, and under a legal hold neither it nor the closing
-- process may change them.
grant select, insert, delete on strike_shift_signups to cva_api;

create trigger cva_hold_guard before insert or delete or update on strike_shift_signups
  for each row execute function cva_reject_write_under_legal_hold();

-- Down Migration

drop table strike_shift_signups;
drop table strike_shifts;
