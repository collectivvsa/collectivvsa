-- Adds indexes on member and group references, so deleting a member or a group finds their rows quickly.
-- Up Migration

create index if not exists posts_author_participant_id_idx on posts (author_participant_id);
create index if not exists poll_responses_participant_id_idx on poll_responses (participant_id);
create index if not exists post_agreements_participant_id_idx on post_agreements (participant_id);
create index if not exists reports_reporter_participant_id_idx on reports (reporter_participant_id);
create index if not exists reports_author_participant_id_idx on reports (author_participant_id);
create index if not exists reports_initiative_id_idx on reports (initiative_id);
create index if not exists refresh_tokens_initiative_id_idx on refresh_tokens (initiative_id);
create index if not exists organizer_credentials_initiative_id_idx on organizer_credentials (initiative_id);

-- Down Migration

drop index if exists organizer_credentials_initiative_id_idx;
drop index if exists refresh_tokens_initiative_id_idx;
drop index if exists reports_initiative_id_idx;
drop index if exists reports_author_participant_id_idx;
drop index if exists reports_reporter_participant_id_idx;
drop index if exists post_agreements_participant_id_idx;
drop index if exists poll_responses_participant_id_idx;
drop index if exists posts_author_participant_id_idx;
