-- Lets a member send the organizing team, in their team conversation, how many coworkers named them as
-- someone they would go to. The count is one value encrypted under the group's content key, written once
-- by the server.
-- Up Migration

alter table team_messages add column trust_share_enc bytea;

-- Down Migration

alter table team_messages drop column trust_share_enc;
