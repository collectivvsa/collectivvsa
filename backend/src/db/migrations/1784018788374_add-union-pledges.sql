-- Adds union support pledges and the organizer's estimate of how many coworkers are eligible, which the
-- share of pledges is measured against.
-- Up Migration

alter table initiatives
  add column estimated_unit_size integer
    check (estimated_unit_size is null or estimated_unit_size > 0);

-- One row per member who pledged support, holding only the time of the pledge. Withdrawing deletes the
-- row.
create table authorization_pledges (
  initiative_id  text not null references initiatives(id) on delete cascade,
  participant_id uuid not null references participants(id) on delete cascade,
  pledged_at     timestamptz not null default now(),
  primary key (participant_id)
);
create index authorization_pledges_initiative_id_idx on authorization_pledges (initiative_id);

-- The web server may read, add and delete pledges, but not change one.
grant select, insert, delete on authorization_pledges to cva_api;

-- Down Migration

revoke all privileges on authorization_pledges from cva_api;
drop table authorization_pledges;
alter table initiatives drop column estimated_unit_size;
