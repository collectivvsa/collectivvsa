-- Records which member wrote an announcement the server posts in the group's name, such as a co-organizer
-- cancelling a strike. The link is cleared if that member leaves.
-- Up Migration

alter table posts add column actor_participant_id uuid references participants(id) on delete set null;

create index posts_actor_participant_id_idx on posts (actor_participant_id) where actor_participant_id is not null;

-- Down Migration

drop index posts_actor_participant_id_idx;
alter table posts drop column actor_participant_id;
