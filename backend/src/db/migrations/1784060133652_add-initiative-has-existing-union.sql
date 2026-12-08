-- Adds the organizer's statement, made when creating the group, that a union already represents the
-- workplace.
-- Up Migration

alter table initiatives add column has_existing_union boolean not null default false;

-- Down Migration

alter table initiatives drop column has_existing_union;
