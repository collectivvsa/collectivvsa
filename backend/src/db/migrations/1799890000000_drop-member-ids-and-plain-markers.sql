-- Removes the member id from agreements, strike shift sign-ups, the organizing team's meeting answers,
-- private bookmarks, reports, Contact-us conversations and conversations with the organizing team, and the
-- plain check-in time and read markers from members' rows: each is kept only in its keyed or encrypted form.

-- Up Migration

-- Refuses to run while any of these columns still holds a value, naming each, so nothing is dropped that
-- was not first moved to its keyed or encrypted form.
do $$
declare
  left_over text[] := array[]::text[];
begin
  if exists (select 1 from post_agreements where participant_id is not null) then
    left_over := left_over || 'post_agreements.participant_id'::text;
  end if;
  if exists (select 1 from strike_shift_signups where participant_id is not null) then
    left_over := left_over || 'strike_shift_signups.participant_id'::text;
  end if;
  if exists (select 1 from room_meeting_answers where participant_id is not null) then
    left_over := left_over || 'room_meeting_answers.participant_id'::text;
  end if;
  if exists (select 1 from participants where checked_in_at is not null) then
    left_over := left_over || 'participants.checked_in_at'::text;
  end if;
  if exists (select 1 from post_bookmarks where owner_participant_id is not null) then
    left_over := left_over || 'post_bookmarks.owner_participant_id'::text;
  end if;
  if exists (select 1 from reports where reporter_participant_id is not null) then
    left_over := left_over || 'reports.reporter_participant_id'::text;
  end if;
  if exists (select 1 from support_conversations where author_participant_id is not null) then
    left_over := left_over || 'support_conversations.author_participant_id'::text;
  end if;
  if exists (select 1 from team_messages where member_id is not null) then
    left_over := left_over || 'team_messages.member_id'::text;
  end if;
  if exists (select 1 from team_thread_reads where member_id is not null) then
    left_over := left_over || 'team_thread_reads.member_id'::text;
  end if;
  if exists (
    select 1 from participants
     where read_feed_at is not null or read_room_at is not null or read_support_at is not null or read_team_at is not null
        or read_verified_at is not null or refs_feed_at is not null or refs_room_at is not null or refs_verified_at is not null
  ) then
    left_over := left_over || 'participants read markers'::text;
  end if;
  if cardinality(left_over) > 0 then
    raise exception 'rows still in the old form, convert them before this migration: %', array_to_string(left_over, ', ');
  end if;
end;
$$;

-- Agreements with posts: one row per member and post, keyed by the post and the fingerprint.
alter table post_agreements drop constraint post_agreements_one_link;
drop index post_agreements_participant_uidx;
drop index post_agreements_participant_id_idx;
alter table post_agreements alter column member_link set not null;
alter table post_agreements add constraint post_agreements_pkey primary key using index post_agreements_link_uidx;
alter table post_agreements drop column participant_id;
revoke update (member_link) on post_agreements from cva_api;

-- Strike shift sign-ups: one row per member and shift, keyed by the shift and the fingerprint, each with
-- whether the member is confirmed.
alter table strike_shift_signups drop constraint strike_shift_signups_one_link, drop constraint strike_shift_signups_link_confirmed;
drop index strike_shift_signups_participant_uidx;
drop index strike_shift_signups_participant_idx;
alter table strike_shift_signups alter column member_link set not null, alter column confirmed set not null;
alter table strike_shift_signups add constraint strike_shift_signups_pkey primary key using index strike_shift_signups_link_uidx;
alter table strike_shift_signups drop column participant_id;
revoke update (member_link) on strike_shift_signups from cva_api;

-- The organizing team's answers to its meetings: one row per member and meeting, keyed by the meeting's
-- post and the fingerprint.
alter table room_meeting_answers drop constraint room_meeting_answers_one_link;
drop index room_meeting_answers_participant_uidx;
alter table room_meeting_answers alter column member_link set not null;
alter table room_meeting_answers add constraint room_meeting_answers_pkey primary key using index room_meeting_answers_link_uidx;
alter table room_meeting_answers drop column participant_id;
revoke update (member_link) on room_meeting_answers from cva_api;

-- A member's own row holds neither a check-in time nor plain read markers: check-ins are rows under the
-- member's fingerprint, and the read markers are one value encrypted with the group's content key.
alter table participants
  drop column checked_in_at,
  drop column read_feed_at,
  drop column read_room_at,
  drop column read_support_at,
  drop column read_team_at,
  drop column read_verified_at,
  drop column refs_feed_at,
  drop column refs_room_at,
  drop column refs_verified_at;

-- Bookmarks: a member's private one carries their fingerprint for the post, and a shared one or the
-- organizer's carries none.
alter table post_bookmarks drop constraint post_bookmarks_one_owner, drop constraint post_bookmarks_owner_shape;
drop index post_bookmarks_participant_uniq;
drop index post_bookmarks_owner_participant_id_idx;
alter table post_bookmarks add constraint post_bookmarks_owner_shape check ((owner_role = 'participant') = (owner_link is not null));
alter table post_bookmarks drop column owner_participant_id;

-- Reports: the filer is named only by their fingerprint for the report group.
alter table reports drop constraint reports_one_reporter;
drop index reports_participant_post_uniq;
drop index reports_reporter_participant_id_idx;
alter table reports drop column reporter_participant_id;

-- Contact-us conversations: the member is named only by their fingerprint for that conversation.
alter table support_conversations drop constraint support_conversations_one_author;
drop index support_conversations_participant_uniq;
drop index support_conversations_report_owner_idx;
alter table support_conversations drop column author_participant_id;

-- Conversations with the organizing team: every message names its member by the fingerprint, and the
-- team's reading records are one per member of the team and conversation.
alter table team_messages drop constraint team_messages_one_member, drop constraint team_messages_author_shape;
drop index team_messages_thread_idx;
alter table team_messages alter column member_link set not null;
alter table team_messages drop column member_id;
drop index team_messages_link_thread_idx;
create index team_messages_link_thread_idx on team_messages (initiative_id, member_link, created_at);
revoke update (member_link, author_id) on team_messages from cva_api;

alter table team_thread_reads drop constraint team_thread_reads_one_member;
drop index team_thread_reads_member_uidx;
drop index team_thread_reads_member_idx;
alter table team_thread_reads alter column member_link set not null;
alter table team_thread_reads add constraint team_thread_reads_pkey primary key using index team_thread_reads_link_uidx;
alter table team_thread_reads drop column member_id;

-- The notice that the organizing team wrote finds its member from the note kept for it, only if the team
-- wrote the message and the member does not lead. The note goes once the member reads past the message.
create or replace function member_notice_delivery(p_notice text, p_ref uuid)
returns table (
  channel text,
  notify_value_enc bytea,
  contact_dek_ref text,
  notify_lang text,
  push_id uuid,
  endpoint_hash text,
  subscription_enc bytea,
  initiative_id text,
  owner_role text
)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  member uuid;
begin
  if p_notice = 'team_message' then
    select p.id into member
      from public.team_messages m
      join public.member_notice_routes nr on nr.notice = 'team_message' and nr.ref = m.id
      join public.participants p on p.id = nr.participant_id
     where m.id = p_ref
       and p.initiative_id = m.initiative_id
       and m.author_id is not null
       and m.author_id is distinct from p.id
       and not (p.is_organizer or p.co_organizer_state = 'accepted');
  elsif p_notice = 'key_arrived' then
    select r.participant_id into member
      from public.group_key_requests r
      join public.participants p on p.id = r.participant_id
     where r.id = p_ref
       and r.status = 'waiting'
       and r.public_key = p.public_key
       and exists (select 1 from public.group_key_answers a where a.request_id = r.id and a.decision = 'grant');
  end if;
  if member is null then
    return;
  end if;
  return query
    select 'email'::text, p.notify_email_enc, i.contact_dek_ref, p.notify_lang,
           null::uuid, null::text, null::bytea, p.initiative_id, null::text
      from public.participants p
      join public.initiatives i on i.id = p.initiative_id
     where p.id = member and i.status <> 'closing'
       and p.notify_email and p.notify_email_digests and p.notify_email_enc is not null
    union all
    select 'push'::text, null::bytea, i.contact_dek_ref, ps.notify_lang,
           ps.id, ps.endpoint_hash, ps.subscription_enc, ps.initiative_id, ps.owner_role::text
      from public.push_subscriptions ps
      join public.initiatives i on i.id = ps.initiative_id
     where ps.participant_id = member and ps.owner_role = 'participant' and i.status <> 'closing';
end;
$$;

-- Down Migration

alter table participants
  add column checked_in_at timestamptz,
  add column read_feed_at timestamptz,
  add column read_room_at timestamptz,
  add column read_support_at timestamptz,
  add column read_team_at timestamptz,
  add column read_verified_at timestamptz,
  add column refs_feed_at timestamptz,
  add column refs_room_at timestamptz,
  add column refs_verified_at timestamptz;
grant select (checked_in_at, read_feed_at, read_room_at, read_support_at, read_team_at, read_verified_at, refs_feed_at, refs_room_at, refs_verified_at),
      insert (checked_in_at, read_feed_at, read_room_at, read_support_at, read_team_at, read_verified_at, refs_feed_at, refs_room_at, refs_verified_at),
      update (checked_in_at, read_feed_at, read_room_at, read_support_at, read_team_at, read_verified_at, refs_feed_at, refs_room_at, refs_verified_at)
   on participants to cva_api;
grant select (checked_in_at) on participants to cva_admin;

alter table team_thread_reads add column member_id uuid references participants(id) on delete cascade;
alter table team_thread_reads drop constraint team_thread_reads_pkey;
alter table team_thread_reads alter column member_link drop not null;
create unique index team_thread_reads_link_uidx on team_thread_reads (lead_id, member_link);
create unique index team_thread_reads_member_uidx on team_thread_reads (lead_id, member_id);
create index team_thread_reads_member_idx on team_thread_reads (member_id);
alter table team_thread_reads add constraint team_thread_reads_one_member check ((member_id is null) <> (member_link is null));

alter table team_messages add column member_id uuid references participants(id) on delete cascade;
alter table team_messages alter column member_link drop not null;
drop index team_messages_link_thread_idx;
create index team_messages_link_thread_idx on team_messages (initiative_id, member_link, created_at) where member_link is not null;
create index team_messages_thread_idx on team_messages (initiative_id, member_id, created_at);
alter table team_messages add constraint team_messages_one_member check ((member_id is null) <> (member_link is null));
alter table team_messages add constraint team_messages_author_shape check (author_id is not null or member_link is not null);
grant update (member_link, member_id, author_id) on team_messages to cva_api;

alter table support_conversations add column author_participant_id uuid references participants(id) on delete cascade;
create unique index support_conversations_participant_uniq on support_conversations (author_participant_id)
  where author_participant_id is not null and kind = 'member';
create index support_conversations_report_owner_idx on support_conversations (author_participant_id, kind);
alter table support_conversations add constraint support_conversations_one_author check (author_participant_id is null or author_link is null);

alter table reports add column reporter_participant_id uuid references participants(id) on delete cascade;
create unique index reports_participant_post_uniq on reports (post_id, reporter_participant_id) where reporter_participant_id is not null;
create index reports_reporter_participant_id_idx on reports (reporter_participant_id);
alter table reports add constraint reports_one_reporter check (reporter_participant_id is null or reporter_link is null);

alter table post_bookmarks add column owner_participant_id uuid references participants(id) on delete cascade;
alter table post_bookmarks drop constraint post_bookmarks_owner_shape;
alter table post_bookmarks add constraint post_bookmarks_owner_shape
  check ((owner_role = 'participant') = (owner_participant_id is not null or owner_link is not null));
alter table post_bookmarks add constraint post_bookmarks_one_owner check (owner_participant_id is null or owner_link is null);
create unique index post_bookmarks_participant_uniq on post_bookmarks (post_id, owner_participant_id) where owner_role = 'participant';
create index post_bookmarks_owner_participant_id_idx on post_bookmarks (owner_participant_id);

alter table room_meeting_answers add column participant_id uuid references participants(id) on delete cascade;
alter table room_meeting_answers drop constraint room_meeting_answers_pkey;
alter table room_meeting_answers alter column member_link drop not null;
create unique index room_meeting_answers_link_uidx on room_meeting_answers (post_id, member_link);
create unique index room_meeting_answers_participant_uidx on room_meeting_answers (post_id, participant_id);
alter table room_meeting_answers add constraint room_meeting_answers_one_link check ((participant_id is null) <> (member_link is null));
grant update (member_link, participant_id) on room_meeting_answers to cva_api;

alter table strike_shift_signups add column participant_id uuid references participants(id) on delete cascade;
alter table strike_shift_signups drop constraint strike_shift_signups_pkey;
alter table strike_shift_signups alter column member_link drop not null, alter column confirmed drop not null;
create unique index strike_shift_signups_link_uidx on strike_shift_signups (shift_id, member_link);
create unique index strike_shift_signups_participant_uidx on strike_shift_signups (shift_id, participant_id);
create index strike_shift_signups_participant_idx on strike_shift_signups (participant_id);
alter table strike_shift_signups add constraint strike_shift_signups_one_link check ((participant_id is null) <> (member_link is null));
alter table strike_shift_signups add constraint strike_shift_signups_link_confirmed check (member_link is null or confirmed is not null);
grant update (member_link, confirmed, participant_id) on strike_shift_signups to cva_api;

alter table post_agreements add column participant_id uuid references participants(id) on delete cascade;
alter table post_agreements drop constraint post_agreements_pkey;
alter table post_agreements alter column member_link drop not null;
create unique index post_agreements_link_uidx on post_agreements (post_id, member_link);
create unique index post_agreements_participant_uidx on post_agreements (post_id, participant_id);
create index post_agreements_participant_id_idx on post_agreements (participant_id);
alter table post_agreements add constraint post_agreements_one_link check ((participant_id is null) <> (member_link is null));
grant update (member_link, participant_id) on post_agreements to cva_api;

create or replace function member_notice_delivery(p_notice text, p_ref uuid)
returns table (
  channel text,
  notify_value_enc bytea,
  contact_dek_ref text,
  notify_lang text,
  push_id uuid,
  endpoint_hash text,
  subscription_enc bytea,
  initiative_id text,
  owner_role text
)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  member uuid;
begin
  if p_notice = 'team_message' then
    select p.id into member
      from public.team_messages m
      left join public.member_notice_routes nr on nr.notice = 'team_message' and nr.ref = m.id
      join public.participants p on p.id = coalesce(m.member_id, nr.participant_id)
     where m.id = p_ref
       and p.initiative_id = m.initiative_id
       and m.author_id is not null
       and m.author_id is distinct from p.id
       and not (p.is_organizer or p.co_organizer_state = 'accepted')
       and (p.read_team_at is null or p.read_team_at < m.created_at);
  elsif p_notice = 'key_arrived' then
    select r.participant_id into member
      from public.group_key_requests r
      join public.participants p on p.id = r.participant_id
     where r.id = p_ref
       and r.status = 'waiting'
       and r.public_key = p.public_key
       and exists (select 1 from public.group_key_answers a where a.request_id = r.id and a.decision = 'grant');
  end if;
  if member is null then
    return;
  end if;
  return query
    select 'email'::text, p.notify_email_enc, i.contact_dek_ref, p.notify_lang,
           null::uuid, null::text, null::bytea, p.initiative_id, null::text
      from public.participants p
      join public.initiatives i on i.id = p.initiative_id
     where p.id = member and i.status <> 'closing'
       and p.notify_email and p.notify_email_digests and p.notify_email_enc is not null
    union all
    select 'push'::text, null::bytea, i.contact_dek_ref, ps.notify_lang,
           ps.id, ps.endpoint_hash, ps.subscription_enc, ps.initiative_id, ps.owner_role::text
      from public.push_subscriptions ps
      join public.initiatives i on i.id = ps.initiative_id
     where ps.participant_id = member and ps.owner_role = 'participant' and i.status <> 'closing';
end;
$$;
