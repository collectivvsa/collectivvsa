-- Adds strike commitments, a per-group switch for whether day-of check-in is offered (off by default), and
-- removes the final-poll flag from posts.
-- Up Migration

alter table initiatives add column checkin_enabled boolean not null default false;

-- One row per member who has committed to join the scheduled strike. Withdrawing deletes the row.
create table strike_commitments (
  initiative_id  text not null references initiatives(id) on delete cascade,
  participant_id uuid not null references participants(id) on delete cascade,
  committed_at   timestamptz not null default now(),
  primary key (participant_id)
);

create index strike_commitments_initiative_id_idx on strike_commitments (initiative_id);

alter table posts drop column is_final;

-- The web server may read, add and delete commitments, but not change one.
grant select, insert, delete on strike_commitments to cva_api;

-- Down Migration

revoke all privileges on strike_commitments from cva_api;
alter table posts add column is_final boolean not null default false;
drop table strike_commitments;
alter table initiatives drop column checkin_enabled;