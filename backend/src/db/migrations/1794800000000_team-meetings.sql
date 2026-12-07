-- Up Migration

alter table team_messages add column meeting_enc bytea;
grant update (meeting_enc) on team_messages to cva_api;

-- Down Migration

revoke update (meeting_enc) on team_messages from cva_api;
alter table team_messages drop column meeting_enc;
