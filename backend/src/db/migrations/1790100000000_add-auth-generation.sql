-- Adds a sign-in generation number to members and organizer login keys. Each access token carries it, so
-- raising it makes every earlier token stop working.
-- Up Migration

alter table participants add column auth_generation integer not null default 0;
alter table organizer_credentials add column auth_generation integer not null default 0;

-- Grants the web server access to the members' new column.
grant select (auth_generation) on participants to cva_api;
grant insert (auth_generation) on participants to cva_api;
grant update (auth_generation) on participants to cva_api;

-- Down Migration

revoke select (auth_generation) on participants from cva_api;
revoke insert (auth_generation) on participants from cva_api;
revoke update (auth_generation) on participants from cva_api;

alter table organizer_credentials drop column auth_generation;
alter table participants drop column auth_generation;
