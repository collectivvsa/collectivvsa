-- Lets the six answer tables (poll votes, strike and meeting commitments, structure test answers, verified
-- event answers and union pledges) store who answered under a keyed fingerprint instead of the member's
-- id. Rows from before keep the id until a one-time conversion; each row holds exactly one of the two.

-- Up Migration

-- Strike commitments: the fingerprint and the confirmation, the member id made optional, and one row per
-- member either way.
alter table strike_commitments add column member_link text, add column confirmed boolean;
alter table strike_commitments drop constraint strike_commitments_pkey;
alter table strike_commitments alter column participant_id drop not null;
create unique index strike_commitments_participant_uidx on strike_commitments (participant_id);
create unique index strike_commitments_link_uidx on strike_commitments (member_link);
alter table strike_commitments add constraint strike_commitments_one_link check ((participant_id is null) <> (member_link is null));
alter table strike_commitments add constraint strike_commitments_link_confirmed check (member_link is null or confirmed is not null);
grant update (member_link, confirmed, participant_id) on strike_commitments to cva_api;

-- Meeting replies, the same way.
alter table meeting_commitments add column member_link text, add column confirmed boolean;
alter table meeting_commitments drop constraint meeting_commitments_pkey;
alter table meeting_commitments alter column participant_id drop not null;
create unique index meeting_commitments_participant_uidx on meeting_commitments (participant_id);
create unique index meeting_commitments_link_uidx on meeting_commitments (member_link);
alter table meeting_commitments add constraint meeting_commitments_one_link check ((participant_id is null) <> (member_link is null));
alter table meeting_commitments add constraint meeting_commitments_link_confirmed check (member_link is null or confirmed is not null);
grant update (member_link, confirmed, participant_id) on meeting_commitments to cva_api;

-- Union pledges, the same way.
alter table authorization_pledges add column member_link text, add column confirmed boolean;
alter table authorization_pledges drop constraint authorization_pledges_pkey;
alter table authorization_pledges alter column participant_id drop not null;
create unique index authorization_pledges_participant_uidx on authorization_pledges (participant_id);
create unique index authorization_pledges_link_uidx on authorization_pledges (member_link);
alter table authorization_pledges add constraint authorization_pledges_one_link check ((participant_id is null) <> (member_link is null));
alter table authorization_pledges add constraint authorization_pledges_link_confirmed check (member_link is null or confirmed is not null);
grant update (member_link, confirmed, participant_id) on authorization_pledges to cva_api;

-- Structure test answers, the same way. The web server already holds update on the whole table.
alter table test_commitments add column member_link text, add column confirmed boolean;
alter table test_commitments drop constraint test_commitments_pkey;
alter table test_commitments alter column participant_id drop not null;
create unique index test_commitments_participant_uidx on test_commitments (participant_id);
create unique index test_commitments_link_uidx on test_commitments (member_link);
alter table test_commitments add constraint test_commitments_one_link check ((participant_id is null) <> (member_link is null));
alter table test_commitments add constraint test_commitments_link_confirmed check (member_link is null or confirmed is not null);

-- Verified event answers: one row per member per event kind, either way.
alter table verified_event_answers add column member_link text, add column confirmed boolean;
alter table verified_event_answers drop constraint verified_event_answers_pkey;
alter table verified_event_answers alter column participant_id drop not null;
create unique index verified_event_answers_participant_uidx on verified_event_answers (initiative_id, kind, participant_id);
create unique index verified_event_answers_link_uidx on verified_event_answers (initiative_id, kind, member_link);
alter table verified_event_answers add constraint verified_event_answers_one_link check ((participant_id is null) <> (member_link is null));
alter table verified_event_answers add constraint verified_event_answers_link_confirmed check (member_link is null or confirmed is not null);
grant update (member_link, confirmed, participant_id) on verified_event_answers to cva_api;

-- Poll votes: one row per member per poll, either way. The web server already holds update on the table.
alter table poll_responses add column member_link text, add column confirmed boolean;
alter table poll_responses drop constraint poll_responses_pkey;
alter table poll_responses alter column participant_id drop not null;
create unique index poll_responses_participant_uidx on poll_responses (poll_id, participant_id);
create unique index poll_responses_link_uidx on poll_responses (poll_id, member_link);
alter table poll_responses add constraint poll_responses_one_link check ((participant_id is null) <> (member_link is null));
alter table poll_responses add constraint poll_responses_link_confirmed check (member_link is null or confirmed is not null);

-- Down Migration

revoke update (member_link, confirmed, participant_id) on verified_event_answers from cva_api;
revoke update (member_link, confirmed, participant_id) on authorization_pledges from cva_api;
revoke update (member_link, confirmed, participant_id) on meeting_commitments from cva_api;
revoke update (member_link, confirmed, participant_id) on strike_commitments from cva_api;

delete from poll_responses where participant_id is null;
alter table poll_responses drop constraint poll_responses_link_confirmed, drop constraint poll_responses_one_link;
drop index poll_responses_link_uidx;
drop index poll_responses_participant_uidx;
alter table poll_responses alter column participant_id set not null;
alter table poll_responses add primary key (poll_id, participant_id);
alter table poll_responses drop column confirmed, drop column member_link;

delete from verified_event_answers where participant_id is null;
alter table verified_event_answers drop constraint verified_event_answers_link_confirmed, drop constraint verified_event_answers_one_link;
drop index verified_event_answers_link_uidx;
drop index verified_event_answers_participant_uidx;
alter table verified_event_answers alter column participant_id set not null;
alter table verified_event_answers add primary key (initiative_id, kind, participant_id);
alter table verified_event_answers drop column confirmed, drop column member_link;

delete from test_commitments where participant_id is null;
alter table test_commitments drop constraint test_commitments_link_confirmed, drop constraint test_commitments_one_link;
drop index test_commitments_link_uidx;
drop index test_commitments_participant_uidx;
alter table test_commitments alter column participant_id set not null;
alter table test_commitments add primary key (participant_id);
alter table test_commitments drop column confirmed, drop column member_link;

delete from authorization_pledges where participant_id is null;
alter table authorization_pledges drop constraint authorization_pledges_link_confirmed, drop constraint authorization_pledges_one_link;
drop index authorization_pledges_link_uidx;
drop index authorization_pledges_participant_uidx;
alter table authorization_pledges alter column participant_id set not null;
alter table authorization_pledges add primary key (participant_id);
alter table authorization_pledges drop column confirmed, drop column member_link;

delete from meeting_commitments where participant_id is null;
alter table meeting_commitments drop constraint meeting_commitments_link_confirmed, drop constraint meeting_commitments_one_link;
drop index meeting_commitments_link_uidx;
drop index meeting_commitments_participant_uidx;
alter table meeting_commitments alter column participant_id set not null;
alter table meeting_commitments add primary key (participant_id);
alter table meeting_commitments drop column confirmed, drop column member_link;

delete from strike_commitments where participant_id is null;
alter table strike_commitments drop constraint strike_commitments_link_confirmed, drop constraint strike_commitments_one_link;
drop index strike_commitments_link_uidx;
drop index strike_commitments_participant_uidx;
alter table strike_commitments alter column participant_id set not null;
alter table strike_commitments add primary key (participant_id);
alter table strike_commitments drop column confirmed, drop column member_link;
