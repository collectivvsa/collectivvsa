-- Adds a flag on each post for whether the organizer agrees with it, kept apart from members' agreements.
-- Up Migration

alter table posts add column organizer_agreed boolean not null default false;

-- Down Migration

alter table posts drop column organizer_agreed;
