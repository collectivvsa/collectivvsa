-- Adds an avatar to each member and to the organizer, stored as the name of a picture, not as an image.
-- Up Migration

alter table participants add column avatar text not null default 'cat';
alter table initiatives  add column organizer_avatar text not null default 'cat';

-- Grants the web server read access to the members' new avatar column.
grant select (avatar) on participants to cva_api;

-- Down Migration

revoke select (avatar) on participants from cva_api;
alter table initiatives  drop column organizer_avatar;
alter table participants drop column avatar;
