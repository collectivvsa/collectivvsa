-- The language an operator's own notices are written in, saved with their notification settings from the
-- language their console is shown in. English when it was never saved.
-- Up Migration

alter table admin_accounts add column notify_lang text check (notify_lang in ('en', 'es'));

grant select (notify_lang) on admin_accounts to cva_notification_worker;

-- Down Migration

revoke select (notify_lang) on admin_accounts from cva_notification_worker;
alter table admin_accounts drop column notify_lang;
