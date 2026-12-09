-- When each member of the organizing team last opened each member's conversation with the team, so the
-- badge and the "New" mark on that conversation clear for the one who opened it. Kept for that person alone.
-- Up Migration

create table team_thread_reads (
  initiative_id text not null references initiatives (id) on delete cascade,
  lead_id uuid not null references participants (id) on delete cascade,
  member_id uuid not null references participants (id) on delete cascade,
  read_at timestamptz not null,
  primary key (lead_id, member_id)
);
create index team_thread_reads_member_idx on team_thread_reads (member_id);

grant select, insert, update, delete on team_thread_reads to cva_api;

-- Down Migration

drop table if exists team_thread_reads;
