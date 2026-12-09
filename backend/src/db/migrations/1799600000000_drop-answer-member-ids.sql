-- Removes the member id from the six answer tables (poll votes, strike and meeting commitments, structure
-- test answers, verified event answers and union pledges). Every answer is stored only under the member's
-- keyed fingerprint now, and that fingerprint becomes each table's key.

-- Up Migration

-- Strike commitments: one row per member, keyed by the fingerprint alone.
alter table strike_commitments drop constraint strike_commitments_one_link, drop constraint strike_commitments_link_confirmed;
drop index strike_commitments_participant_uidx;
alter table strike_commitments alter column member_link set not null, alter column confirmed set not null;
alter table strike_commitments add constraint strike_commitments_pkey primary key using index strike_commitments_link_uidx;
alter table strike_commitments drop column participant_id;
revoke update (member_link) on strike_commitments from cva_api;

-- Meeting replies, the same way.
alter table meeting_commitments drop constraint meeting_commitments_one_link, drop constraint meeting_commitments_link_confirmed;
drop index meeting_commitments_participant_uidx;
alter table meeting_commitments alter column member_link set not null, alter column confirmed set not null;
alter table meeting_commitments add constraint meeting_commitments_pkey primary key using index meeting_commitments_link_uidx;
alter table meeting_commitments drop column participant_id;
revoke update (member_link) on meeting_commitments from cva_api;

-- Union pledges, the same way.
alter table authorization_pledges drop constraint authorization_pledges_one_link, drop constraint authorization_pledges_link_confirmed;
drop index authorization_pledges_participant_uidx;
alter table authorization_pledges alter column member_link set not null, alter column confirmed set not null;
alter table authorization_pledges add constraint authorization_pledges_pkey primary key using index authorization_pledges_link_uidx;
alter table authorization_pledges drop column participant_id;
revoke update (member_link) on authorization_pledges from cva_api;

-- Structure test answers, the same way.
alter table test_commitments drop constraint test_commitments_one_link, drop constraint test_commitments_link_confirmed;
drop index test_commitments_participant_uidx;
alter table test_commitments alter column member_link set not null, alter column confirmed set not null;
alter table test_commitments add constraint test_commitments_pkey primary key using index test_commitments_link_uidx;
alter table test_commitments drop column participant_id;

-- Verified event answers: one row per member per event kind, keyed by the group, the kind and the
-- fingerprint.
alter table verified_event_answers drop constraint verified_event_answers_one_link, drop constraint verified_event_answers_link_confirmed;
drop index verified_event_answers_participant_uidx;
drop index verified_event_answers_participant_idx;
alter table verified_event_answers alter column member_link set not null, alter column confirmed set not null;
alter table verified_event_answers add constraint verified_event_answers_pkey primary key using index verified_event_answers_link_uidx;
alter table verified_event_answers drop column participant_id;
revoke update (member_link) on verified_event_answers from cva_api;

-- Poll votes: one row per member per poll, keyed by the poll and the fingerprint.
alter table poll_responses drop constraint poll_responses_one_link, drop constraint poll_responses_link_confirmed;
drop index poll_responses_participant_uidx;
drop index poll_responses_participant_id_idx;
alter table poll_responses alter column member_link set not null, alter column confirmed set not null;
alter table poll_responses add constraint poll_responses_pkey primary key using index poll_responses_link_uidx;
alter table poll_responses drop column participant_id;

-- Down Migration

alter table poll_responses add column participant_id uuid references participants(id) on delete cascade;
alter table poll_responses drop constraint poll_responses_pkey;
alter table poll_responses alter column member_link drop not null, alter column confirmed drop not null;
create unique index poll_responses_link_uidx on poll_responses (poll_id, member_link);
create unique index poll_responses_participant_uidx on poll_responses (poll_id, participant_id);
create index poll_responses_participant_id_idx on poll_responses (participant_id);
alter table poll_responses add constraint poll_responses_one_link check ((participant_id is null) <> (member_link is null));
alter table poll_responses add constraint poll_responses_link_confirmed check (member_link is null or confirmed is not null);

alter table verified_event_answers add column participant_id uuid references participants(id) on delete cascade;
alter table verified_event_answers drop constraint verified_event_answers_pkey;
alter table verified_event_answers alter column member_link drop not null, alter column confirmed drop not null;
create unique index verified_event_answers_link_uidx on verified_event_answers (initiative_id, kind, member_link);
create unique index verified_event_answers_participant_uidx on verified_event_answers (initiative_id, kind, participant_id);
create index verified_event_answers_participant_idx on verified_event_answers (participant_id);
alter table verified_event_answers add constraint verified_event_answers_one_link check ((participant_id is null) <> (member_link is null));
alter table verified_event_answers add constraint verified_event_answers_link_confirmed check (member_link is null or confirmed is not null);
grant update (member_link, participant_id) on verified_event_answers to cva_api;

alter table test_commitments add column participant_id uuid references participants(id) on delete cascade;
alter table test_commitments drop constraint test_commitments_pkey;
alter table test_commitments alter column member_link drop not null, alter column confirmed drop not null;
create unique index test_commitments_link_uidx on test_commitments (member_link);
create unique index test_commitments_participant_uidx on test_commitments (participant_id);
alter table test_commitments add constraint test_commitments_one_link check ((participant_id is null) <> (member_link is null));
alter table test_commitments add constraint test_commitments_link_confirmed check (member_link is null or confirmed is not null);

alter table authorization_pledges add column participant_id uuid references participants(id) on delete cascade;
alter table authorization_pledges drop constraint authorization_pledges_pkey;
alter table authorization_pledges alter column member_link drop not null, alter column confirmed drop not null;
create unique index authorization_pledges_link_uidx on authorization_pledges (member_link);
create unique index authorization_pledges_participant_uidx on authorization_pledges (participant_id);
alter table authorization_pledges add constraint authorization_pledges_one_link check ((participant_id is null) <> (member_link is null));
alter table authorization_pledges add constraint authorization_pledges_link_confirmed check (member_link is null or confirmed is not null);
grant update (member_link, participant_id) on authorization_pledges to cva_api;

alter table meeting_commitments add column participant_id uuid references participants(id) on delete cascade;
alter table meeting_commitments drop constraint meeting_commitments_pkey;
alter table meeting_commitments alter column member_link drop not null, alter column confirmed drop not null;
create unique index meeting_commitments_link_uidx on meeting_commitments (member_link);
create unique index meeting_commitments_participant_uidx on meeting_commitments (participant_id);
alter table meeting_commitments add constraint meeting_commitments_one_link check ((participant_id is null) <> (member_link is null));
alter table meeting_commitments add constraint meeting_commitments_link_confirmed check (member_link is null or confirmed is not null);
grant update (member_link, participant_id) on meeting_commitments to cva_api;

alter table strike_commitments add column participant_id uuid references participants(id) on delete cascade;
alter table strike_commitments drop constraint strike_commitments_pkey;
alter table strike_commitments alter column member_link drop not null, alter column confirmed drop not null;
create unique index strike_commitments_link_uidx on strike_commitments (member_link);
create unique index strike_commitments_participant_uidx on strike_commitments (participant_id);
alter table strike_commitments add constraint strike_commitments_one_link check ((participant_id is null) <> (member_link is null));
alter table strike_commitments add constraint strike_commitments_link_confirmed check (member_link is null or confirmed is not null);
grant update (member_link, participant_id) on strike_commitments to cva_api;
