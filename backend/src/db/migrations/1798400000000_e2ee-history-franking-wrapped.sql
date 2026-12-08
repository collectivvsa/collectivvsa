-- Replaces the plain franking tag columns of re-sealed team messages and suggestions with columns
-- encrypted under the group's content key, dropping the plain columns and their values. The web server may
-- set the new team message tag.
-- Up Migration

alter table team_messages drop column franking_tag;
alter table team_messages add column franking_tag_enc bytea;
grant update (franking_tag_enc) on team_messages to cva_api;

alter table document_suggestions drop column franking_tags;
alter table document_suggestions add column franking_tags_enc bytea;

-- Down Migration

revoke update (franking_tag_enc) on team_messages from cva_api;
alter table team_messages drop column if exists franking_tag_enc;
alter table team_messages add column franking_tag text;
grant update (franking_tag) on team_messages to cva_api;

alter table document_suggestions drop column if exists franking_tags_enc;
alter table document_suggestions add column franking_tags text;
