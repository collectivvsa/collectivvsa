-- Up Migration

alter table participants add column avatar_enc bytea;

grant select (avatar_enc) on participants to cva_api;
alter table participants drop column avatar;

-- Down Migration

alter table participants add column avatar text;
grant select (avatar) on participants to cva_api;
revoke select (avatar_enc) on participants from cva_api;
alter table participants drop column avatar_enc;
