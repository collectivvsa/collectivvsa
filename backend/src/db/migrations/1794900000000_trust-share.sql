-- Up Migration

alter table team_messages add column trust_share_enc bytea;

-- Down Migration

alter table team_messages drop column trust_share_enc;
