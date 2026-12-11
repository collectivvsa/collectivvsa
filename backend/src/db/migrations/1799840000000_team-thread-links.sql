-- Lets a member's conversation with the organizing team name that member by a keyed fingerprint instead
-- of their member id, on each message and on the team's reading records. A message the member wrote does
-- not carry their id as its author either. Rows from before keep the id until a one-time conversion.

-- Up Migration

-- Messages: the owner's fingerprint, the member id and the author made optional, every row in one form.
alter table team_messages add column member_link text;
alter table team_messages alter column member_id drop not null;
alter table team_messages alter column author_id drop not null;
alter table team_messages add constraint team_messages_one_member check ((member_id is null) <> (member_link is null));
alter table team_messages add constraint team_messages_author_shape check (author_id is not null or member_link is not null);
create index team_messages_link_thread_idx on team_messages (initiative_id, member_link, created_at) where member_link is not null;
grant update (member_link, member_id, author_id) on team_messages to cva_api;

-- The team's reading records: the conversation's fingerprint, one record per member of the team and
-- conversation either way.
alter table team_thread_reads add column member_link text;
alter table team_thread_reads drop constraint team_thread_reads_pkey;
alter table team_thread_reads alter column member_id drop not null;
create unique index team_thread_reads_member_uidx on team_thread_reads (lead_id, member_id);
create unique index team_thread_reads_link_uidx on team_thread_reads (lead_id, member_link);
alter table team_thread_reads add constraint team_thread_reads_one_member check ((member_id is null) <> (member_link is null));

-- A note that a member is to be told the organizing team wrote to them, kept only until the notice is
-- sent, because the message itself does not name the member. The notification sender never sees it.
create table member_notice_routes (
  ref uuid not null,
  notice text not null check (notice = 'team_message'),
  participant_id uuid not null references participants (id) on delete cascade,
  initiative_id text not null references initiatives (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (notice, ref)
);
create index member_notice_routes_participant_idx on member_notice_routes (participant_id);
grant select, insert, delete on member_notice_routes to cva_api;

-- The notice's member is the message's, or, for a message naming them by fingerprint, the one its note
-- names. It is found only if the team wrote it, the member does not lead, and they have not read past it.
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

-- The sender says a notice is done, and its note is deleted. It learns nothing by saying so.
create function member_notice_done(p_notice text, p_ref uuid)
returns void
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  delete from public.member_notice_routes where notice = p_notice and ref = p_ref;
$$;
revoke all on function member_notice_done(text, uuid) from public;
grant execute on function member_notice_done(text, uuid) to cva_notification_worker;

-- Down Migration

drop function member_notice_done(text, uuid);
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
    select m.member_id into member
      from public.team_messages m
      join public.participants p on p.id = m.member_id
     where m.id = p_ref
       and m.author_id <> m.member_id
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
drop table member_notice_routes;
delete from team_thread_reads where member_id is null;
alter table team_thread_reads drop constraint team_thread_reads_one_member;
drop index team_thread_reads_link_uidx;
drop index team_thread_reads_member_uidx;
alter table team_thread_reads alter column member_id set not null;
alter table team_thread_reads add primary key (lead_id, member_id);
alter table team_thread_reads drop column member_link;
revoke update (member_link, member_id, author_id) on team_messages from cva_api;
delete from team_messages where member_id is null;
drop index team_messages_link_thread_idx;
alter table team_messages drop constraint team_messages_author_shape;
alter table team_messages drop constraint team_messages_one_member;
alter table team_messages alter column author_id set not null;
alter table team_messages alter column member_id set not null;
alter table team_messages drop column member_link;
