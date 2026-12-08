-- Adds actor_recorded, set on a post whose announcement was written by a recorded member. It stays set
-- after that member leaves, without saying who it was.
-- Up Migration

alter table posts add column actor_recorded boolean not null default false;

update posts set actor_recorded = true where actor_participant_id is not null;

-- Down Migration

alter table posts drop column actor_recorded;
