-- Adds an operator mute on a member, kept apart from the organizer's can_post switch, and a freeze that
-- stops posting in a whole group.
-- Up Migration

alter table participants add column operator_muted boolean not null default false;
-- Grants the web server read access to the new member column.
grant select (operator_muted) on participants to cva_api;

alter table initiatives add column frozen boolean not null default false;

-- Down Migration

alter table initiatives drop column if exists frozen;
revoke select (operator_muted) on participants from cva_api;
alter table participants drop column if exists operator_muted;
