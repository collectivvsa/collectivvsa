-- Up Migration

alter table push_subscriptions add column notify_lang text;

grant insert (notify_lang) on push_subscriptions to cva_api;
grant update (notify_lang) on push_subscriptions to cva_api;
grant select (notify_lang) on push_subscriptions to cva_notification_worker, cva_api;

-- Down Migration

revoke insert (notify_lang), update (notify_lang) on push_subscriptions from cva_api;
revoke select (notify_lang) on push_subscriptions from cva_notification_worker, cva_api;

alter table push_subscriptions drop column notify_lang;
