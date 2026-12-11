-- Lets three more tables (agreements with posts, strike shift sign-ups and the organizing team's answers
-- to its meetings) store who acted under a keyed fingerprint instead of the member's id. Rows from before
-- keep the id until a one-time conversion; each row holds exactly one of the two.

-- Up Migration

-- Agreements with posts: the fingerprint, the member id made optional, and one agreement per member and
-- post either way.
alter table post_agreements add column member_link text;
alter table post_agreements drop constraint post_agreements_pkey;
alter table post_agreements alter column participant_id drop not null;
create unique index post_agreements_participant_uidx on post_agreements (post_id, participant_id);
create unique index post_agreements_link_uidx on post_agreements (post_id, member_link);
alter table post_agreements add constraint post_agreements_one_link check ((participant_id is null) <> (member_link is null));
grant update (member_link, participant_id) on post_agreements to cva_api;

-- Strike shift sign-ups: the fingerprint and the confirmation, and one sign-up per member and shift.
alter table strike_shift_signups add column member_link text, add column confirmed boolean;
alter table strike_shift_signups drop constraint strike_shift_signups_pkey;
alter table strike_shift_signups alter column participant_id drop not null;
create unique index strike_shift_signups_participant_uidx on strike_shift_signups (shift_id, participant_id);
create unique index strike_shift_signups_link_uidx on strike_shift_signups (shift_id, member_link);
alter table strike_shift_signups add constraint strike_shift_signups_one_link check ((participant_id is null) <> (member_link is null));
alter table strike_shift_signups add constraint strike_shift_signups_link_confirmed check (member_link is null or confirmed is not null);
grant update (member_link, confirmed, participant_id) on strike_shift_signups to cva_api;

-- The organizing team's answers to its meetings: the fingerprint, and one answer per member and meeting.
alter table room_meeting_answers add column member_link text;
alter table room_meeting_answers drop constraint room_meeting_answers_pkey;
alter table room_meeting_answers alter column participant_id drop not null;
create unique index room_meeting_answers_participant_uidx on room_meeting_answers (post_id, participant_id);
create unique index room_meeting_answers_link_uidx on room_meeting_answers (post_id, member_link);
alter table room_meeting_answers add constraint room_meeting_answers_one_link check ((participant_id is null) <> (member_link is null));
grant update (member_link, participant_id) on room_meeting_answers to cva_api;

-- Down Migration

revoke update (member_link, participant_id) on room_meeting_answers from cva_api;
delete from room_meeting_answers where participant_id is null;
alter table room_meeting_answers drop constraint room_meeting_answers_one_link;
drop index room_meeting_answers_link_uidx;
drop index room_meeting_answers_participant_uidx;
alter table room_meeting_answers alter column participant_id set not null;
alter table room_meeting_answers add primary key (post_id, participant_id);
alter table room_meeting_answers drop column member_link;

revoke update (member_link, confirmed, participant_id) on strike_shift_signups from cva_api;
delete from strike_shift_signups where participant_id is null;
alter table strike_shift_signups drop constraint strike_shift_signups_link_confirmed, drop constraint strike_shift_signups_one_link;
drop index strike_shift_signups_link_uidx;
drop index strike_shift_signups_participant_uidx;
alter table strike_shift_signups alter column participant_id set not null;
alter table strike_shift_signups add primary key (shift_id, participant_id);
alter table strike_shift_signups drop column confirmed, drop column member_link;

revoke update (member_link, participant_id) on post_agreements from cva_api;
delete from post_agreements where participant_id is null;
alter table post_agreements drop constraint post_agreements_one_link;
drop index post_agreements_link_uidx;
drop index post_agreements_participant_uidx;
alter table post_agreements alter column participant_id set not null;
alter table post_agreements add primary key (post_id, participant_id);
alter table post_agreements drop column member_link;
