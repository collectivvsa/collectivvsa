-- Adds co-organizers: members the main organizer invites to share the organizing work. The invitation
-- state, when the member answered, and whether the organizer has seen the answer are kept on the member's
-- row.
-- Up Migration

alter table participants add column co_organizer_state text not null default 'none'
  check (co_organizer_state in ('none', 'pending', 'accepted', 'declined'));

alter table participants add column co_organizer_decided_at timestamptz;

alter table participants add column co_organizer_outcome_ack boolean not null default true;

-- The main organizer cannot also be a co-organizer.
alter table participants add constraint participants_organizer_not_co_organizer
  check (not is_organizer or co_organizer_state = 'none');

create index participants_co_organizers_idx on participants (initiative_id)
  where co_organizer_state = 'accepted';

-- Grants the web server read access to the new columns. The notification sender and the operator console
-- get none.
grant select (co_organizer_state, co_organizer_decided_at, co_organizer_outcome_ack) on participants to cva_api;

-- Down Migration

revoke select (co_organizer_state, co_organizer_decided_at, co_organizer_outcome_ack) on participants from cva_api;
drop index participants_co_organizers_idx;
alter table participants drop constraint participants_organizer_not_co_organizer;
alter table participants drop column co_organizer_outcome_ack;
alter table participants drop column co_organizer_decided_at;
alter table participants drop column co_organizer_state;
