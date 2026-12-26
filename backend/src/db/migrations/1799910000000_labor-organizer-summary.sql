-- A labor organizer's daily summary: two numbers, for the notification process alone.
-- Up Migration

-- Members' conversations with labor organizers waiting for a reply, and those begun since a given time. Nothing
-- else: the process is given this function, never the conversations.
create function professional_case_counts(since timestamptz)
returns table (waiting integer, begun integer)
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select
    (select count(*)::int from (
       select (array_agg(m.sender_role order by m.created_at desc, m.id desc))[1] as last_sender
         from public.support_messages m
         join public.support_conversations c on c.handle = m.handle and c.kind = 'professional'
        group by m.handle
     ) t where t.last_sender = 'member'),
    (select count(*)::int from (
       select m.handle
         from public.support_messages m
         join public.support_conversations c on c.handle = m.handle and c.kind = 'professional'
        group by m.handle
       having min(m.created_at) >= since
     ) b);
$$;
revoke all on function professional_case_counts(timestamptz) from public;
grant execute on function professional_case_counts(timestamptz) to cva_notification_worker;

-- Down Migration

revoke execute on function professional_case_counts(timestamptz) from cva_notification_worker;
drop function professional_case_counts(timestamptz);
