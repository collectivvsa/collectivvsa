-- Up Migration

alter table initiatives add column meeting_date    timestamptz;
alter table initiatives add column meeting_details text;

alter table posts add column meeting_event text
  check (meeting_event in ('cancelled', 'completed'));

create table meeting_commitments (
  initiative_id  text not null references initiatives(id) on delete cascade,
  participant_id uuid not null references participants(id) on delete cascade,
  committed_at   timestamptz not null default now(),
  primary key (participant_id)
);

create index meeting_commitments_initiative_id_idx on meeting_commitments (initiative_id);

grant select, insert, delete on meeting_commitments to cva_api;

-- Down Migration

revoke all privileges on meeting_commitments from cva_api;
drop table meeting_commitments;
alter table posts drop column meeting_event;
alter table initiatives drop column meeting_details;
alter table initiatives drop column meeting_date;
