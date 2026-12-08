-- Records that a post was edited and by whom: the edit time, encrypted under the group's content key
-- (edited_at_enc), and a link to the member who edited it, cleared if that member leaves.
-- Up Migration

alter table posts add column edited_at_enc bytea;

alter table posts add column edited_by_participant_id uuid references participants(id) on delete set null;

create index posts_edited_by_participant_id_idx on posts (edited_by_participant_id)
  where edited_by_participant_id is not null;

-- Down Migration

drop index posts_edited_by_participant_id_idx;
alter table posts drop column edited_by_participant_id;
alter table posts drop column edited_at_enc;
