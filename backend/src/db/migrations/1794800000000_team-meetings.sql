-- Adds meeting invitations to a member's team conversation. An invitation's time, place or link, the
-- member's answer and whether it was held are one value encrypted under the group's content key, which the
-- web server may set.
-- Up Migration

alter table team_messages add column meeting_enc bytea;
grant update (meeting_enc) on team_messages to cva_api;

-- Down Migration

revoke update (meeting_enc) on team_messages from cva_api;
alter table team_messages drop column meeting_enc;
