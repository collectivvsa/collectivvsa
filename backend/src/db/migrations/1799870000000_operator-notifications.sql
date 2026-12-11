-- An operator's own notification email and choices: an email for each Contact us conversation that starts
-- waiting for a reply and for each newly reported post, and a daily summary at an hour of their choosing,
-- in their time zone. The notification process reads the choices and only counts of open and new cases.
-- Up Migration

alter table admin_accounts add column notify_email text;
alter table admin_accounts add column notify_contact_us boolean not null default false;
alter table admin_accounts add column notify_reports boolean not null default false;
alter table admin_accounts add column summary_hour smallint check (summary_hour between 0 and 23);
alter table admin_accounts add column summary_time_zone text check (char_length(summary_time_zone) <= 64);
alter table admin_accounts add column summary_sent_on date;
alter table admin_accounts add constraint admin_accounts_summary_both check ((summary_hour is null) = (summary_time_zone is null));

grant select (id, role, revoked_at, notify_email, notify_contact_us, notify_reports, summary_hour, summary_time_zone, summary_sent_on)
  on admin_accounts to cva_notification_worker;
grant update (summary_sent_on) on admin_accounts to cva_notification_worker;

-- The daily summary's four numbers, and nothing else: Contact us conversations waiting for a reply and those
-- begun since a given time, and reported posts not yet resolved and those first reported since then.
create function operator_case_counts(since timestamptz)
returns table (contact_waiting integer, contact_new integer, reports_open integer, reports_new integer)
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select
    (select count(*)::int from (
       select (array_agg(m.sender_role order by m.created_at desc, m.id desc))[1] as last_sender
         from public.support_messages m
         join public.support_conversations c on c.handle = m.handle and c.kind = 'member'
        group by m.handle
     ) t where t.last_sender = 'member'),
    (select count(*)::int from (
       select m.handle
         from public.support_messages m
         join public.support_conversations c on c.handle = m.handle and c.kind = 'member'
        group by m.handle
       having min(m.created_at) >= since
     ) b),
    (select count(distinct r.post_ref)::int from public.reports r where r.status in ('open', 'escalated')),
    (select count(*)::int from (
       select r.post_ref from public.reports r group by r.post_ref having min(r.created_at) >= since
     ) n);
$$;
revoke all on function operator_case_counts(timestamptz) from public;
grant execute on function operator_case_counts(timestamptz) to cva_notification_worker;

-- Down Migration

revoke execute on function operator_case_counts(timestamptz) from cva_notification_worker;
drop function operator_case_counts(timestamptz);
revoke update (summary_sent_on) on admin_accounts from cva_notification_worker;
revoke select (id, role, revoked_at, notify_email, notify_contact_us, notify_reports, summary_hour, summary_time_zone, summary_sent_on)
  on admin_accounts from cva_notification_worker;
alter table admin_accounts drop constraint admin_accounts_summary_both;
alter table admin_accounts drop column summary_sent_on;
alter table admin_accounts drop column summary_time_zone;
alter table admin_accounts drop column summary_hour;
alter table admin_accounts drop column notify_reports;
alter table admin_accounts drop column notify_contact_us;
alter table admin_accounts drop column notify_email;
