-- Up Migration

alter table posts add column actor_recorded boolean not null default false;

update posts set actor_recorded = true where actor_participant_id is not null;

-- Down Migration

alter table posts drop column actor_recorded;
