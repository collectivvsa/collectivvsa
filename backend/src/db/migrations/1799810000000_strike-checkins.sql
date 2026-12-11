-- Records a member's check-in at the group's strike under their keyed fingerprint, as the verified-only
-- strike's check-ins already are, instead of as a time on the member's own row.

-- Up Migration

-- One row per member who checked in: their fingerprint, whether they are confirmed, and when.
create table strike_checkins (
  initiative_id text not null references initiatives (id) on delete cascade,
  member_link text primary key,
  confirmed boolean not null,
  checked_in_at timestamptz not null default now()
);
create index strike_checkins_initiative_idx on strike_checkins (initiative_id);

-- Only the web server may read and write them, and under a legal hold neither it nor the closing process
-- may change them.
grant select, insert, delete on strike_checkins to cva_api;
grant update (confirmed) on strike_checkins to cva_api;

create trigger cva_hold_guard before insert or delete or update on strike_checkins
  for each row execute function cva_reject_write_under_legal_hold();

-- Down Migration

drop table strike_checkins;
