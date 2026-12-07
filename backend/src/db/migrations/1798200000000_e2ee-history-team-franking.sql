-- Up Migration

alter table team_messages add column franking_tag text;
grant update (body_enc, body_sealed, franking_tag) on team_messages to cva_api;

-- Down Migration

revoke update (body_sealed, franking_tag) on team_messages from cva_api;
alter table team_messages drop column if exists franking_tag;
