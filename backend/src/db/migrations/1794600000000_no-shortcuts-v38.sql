-- Up Migration

alter table participants add column organizing_meta_enc bytea;

alter table initiatives add column majority_test_enc bytea;

create table test_commitments (
  participant_id uuid primary key references participants (id) on delete cascade,
  initiative_id text not null references initiatives (id) on delete cascade,
  committed_from timestamptz,
  took_part_from timestamptz
);
create index test_commitments_initiative_idx on test_commitments (initiative_id);

create table team_messages (
  id uuid primary key default gen_random_uuid(),
  initiative_id text not null references initiatives (id) on delete cascade,
  member_id uuid not null references participants (id) on delete cascade,
  author_id uuid not null references participants (id) on delete cascade,
  created_at timestamptz not null default now(),
  body_enc bytea not null
);
create index team_messages_thread_idx on team_messages (initiative_id, member_id, created_at);

create table organizing_conversations_weekly (
  initiative_id text not null references initiatives (id) on delete cascade,
  week integer not null,
  count integer not null default 0 check (count >= 0),
  primary key (initiative_id, week)
);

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

grant select (organizing_meta_enc), update (organizing_meta_enc) on participants to cva_api;
grant select (majority_test_enc), update (majority_test_enc) on initiatives to cva_api;
grant select, insert, update, delete on test_commitments to cva_api;
grant select, insert, delete on team_messages to cva_api;
grant select, insert, update on organizing_conversations_weekly to cva_api;
grant select, insert, delete on trust_nominations to cva_api;

grant select (initiative_id, week), delete on organizing_conversations_weekly to cva_close_worker;
grant select (initiative_id, expires_at), delete on trust_nominations to cva_close_worker;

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
