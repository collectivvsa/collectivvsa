-- A function the notification sender uses to notify one member when the organizing team writes to them or
-- when their app has been handed the group key, returning nothing while the group is closing.
-- Up Migration

-- Answers only while the notice applies: an unread message from someone else to a member not on the
-- organizing team, or a waiting key request a member's app has answered with the key. Returns encrypted
-- contacts, never the member's id.
create function member_notice_delivery(p_notice text, p_ref uuid)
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

-- Only the notification sender may call it.
revoke all on function member_notice_delivery(text, uuid) from public;
grant execute on function member_notice_delivery(text, uuid) to cva_notification_worker;

-- Down Migration

drop function if exists member_notice_delivery(text, uuid);
