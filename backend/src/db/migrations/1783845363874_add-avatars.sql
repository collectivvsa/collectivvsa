-- Up Migration

alter table participants add column avatar text not null default 'cat';
alter table initiatives  add column organizer_avatar text not null default 'cat';

grant select (avatar) on participants to cva_api;

-- Down Migration

revoke select (avatar) on participants from cva_api;
alter table initiatives  drop column organizer_avatar;
alter table participants drop column avatar;
