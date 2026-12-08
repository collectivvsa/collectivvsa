-- Adds the organizing ladder, the structure test (an action the group sets itself to see how many are
-- in), each member's conversation with the organizing team, weekly conversation counts and trust
-- nominations.
-- Up Migration

-- A member's level on the organizing ladder, their previous level, when it changed and the area they
-- chose, encrypted under the group's content key.
alter table participants add column organizing_meta_enc bytea;

-- The group's running structure test, if any (action, date, target share, workforce estimate and start),
-- encrypted under the content key.
alter table initiatives add column majority_test_enc bytea;

-- Each member's two answers to the running structure test, one row per member, stored as plain times from
-- which each answer counts, rounded up to five minutes. Deleted with the member and when the check ends.
create table test_commitments (
  participant_id uuid primary key references participants (id) on delete cascade,
  initiative_id text not null references initiatives (id) on delete cascade,
  committed_from timestamptz,
  took_part_from timestamptz
);
create index test_commitments_initiative_idx on test_commitments (initiative_id);

-- A member's conversation with the organizing team, one thread per member, each message encrypted under
-- the content key. Deleted when the member leaves, and each message also when its author leaves.
create table team_messages (
  id uuid primary key default gen_random_uuid(),
  initiative_id text not null references initiatives (id) on delete cascade,
  member_id uuid not null references participants (id) on delete cascade,
  author_id uuid not null references participants (id) on delete cascade,
  created_at timestamptz not null default now(),
  body_enc bytea not null
);
create index team_messages_thread_idx on team_messages (initiative_id, member_id, created_at);

-- One count of organizing conversations per group per week, never by whom. Kept four weeks.
create table organizing_conversations_weekly (
  initiative_id text not null references initiatives (id) on delete cascade,
  week integer not null,
  count integer not null default 0 check (count >= 0),
  primary key (initiative_id, week)
);

-- Who named whom is stored only encrypted. The three digests are HMAC-SHA-256 under a key derived from the
-- content key, so a repeat can be refused and nominations counted. Removed after thirty days.
create table trust_nominations (
  id uuid primary key default gen_random_uuid(),
  initiative_id text not null references initiatives (id) on delete cascade,
  pair_digest text not null,
  nominator_digest text not null,
  nominee_digest text not null,
  pair_enc bytea not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  unique (initiative_id, pair_digest)
);
create index trust_nominations_nominee_idx on trust_nominations (initiative_id, nominee_digest);
create index trust_nominations_nominator_idx on trust_nominations (initiative_id, nominator_digest);

-- Only the web server may read and write these. The operator console and the notification sender get no
-- access.
grant select (organizing_meta_enc), update (organizing_meta_enc) on participants to cva_api;
grant select (majority_test_enc), update (majority_test_enc) on initiatives to cva_api;
grant select, insert, update, delete on test_commitments to cva_api;
grant select, insert, delete on team_messages to cva_api;
grant select, insert, update on organizing_conversations_weekly to cva_api;
grant select, insert, delete on trust_nominations to cva_api;

-- The closing process may read only each row's group and week or expiry, and delete rows, for the
-- four-week and thirty-day clean-ups.
grant select (initiative_id, week), delete on organizing_conversations_weekly to cva_close_worker;
grant select (initiative_id, expires_at), delete on trust_nominations to cva_close_worker;

-- Under a legal hold, neither the web server nor the closing process may add, change or delete rows in
-- these tables.
create trigger cva_hold_guard before insert or delete or update on test_commitments
  for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before insert or delete or update on team_messages
  for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before insert or delete or update on organizing_conversations_weekly
  for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before insert or delete or update on trust_nominations
  for each row execute function cva_reject_write_under_legal_hold();

-- Down Migration

drop table trust_nominations;
drop table organizing_conversations_weekly;
drop table team_messages;
drop table test_commitments;
revoke select (majority_test_enc), update (majority_test_enc) on initiatives from cva_api;
revoke select (organizing_meta_enc), update (organizing_meta_enc) on participants from cva_api;
alter table initiatives drop column majority_test_enc;
alter table participants drop column organizing_meta_enc;
