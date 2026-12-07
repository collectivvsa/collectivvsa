-- Up Migration

alter table participants add column co_organizer_state text not null default 'none'
  check (co_organizer_state in ('none', 'pending', 'accepted', 'declined'));

alter table participants add column co_organizer_decided_at timestamptz;

alter table participants add column co_organizer_outcome_ack boolean not null default true;

alter table participants add constraint participants_organizer_not_co_organizer
  check (not is_organizer or co_organizer_state = 'none');

create index participants_co_organizers_idx on participants (initiative_id)
  where co_organizer_state = 'accepted';

grant select (co_organizer_state, co_organizer_decided_at, co_organizer_outcome_ack) on participants to cva_api;

-- Down Migration

revoke select (co_organizer_state, co_organizer_decided_at, co_organizer_outcome_ack) on participants from cva_api;
drop index participants_co_organizers_idx;
alter table participants drop constraint participants_organizer_not_co_organizer;
alter table participants drop column co_organizer_outcome_ack;
alter table participants drop column co_organizer_decided_at;
alter table participants drop column co_organizer_state;
