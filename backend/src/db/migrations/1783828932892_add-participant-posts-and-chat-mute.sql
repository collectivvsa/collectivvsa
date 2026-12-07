-- Up Migration

alter table posts add column author_type text not null default 'organizer'
  check (author_type in ('organizer', 'participant'));
alter table posts add column author_participant_id uuid references participants(id) on delete cascade;

alter table participants add column can_post boolean not null default true;

grant select (can_post) on participants to cva_api;

-- Down Migration

revoke select (can_post) on participants from cva_api;
alter table participants drop column can_post;
alter table posts drop column author_participant_id;
alter table posts drop column author_type;
