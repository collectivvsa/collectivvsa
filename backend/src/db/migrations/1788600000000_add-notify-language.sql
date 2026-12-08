-- Adds the language of a member's or organizer's notifications, stored in plain text beside the
-- notification flags.
-- Up Migration

alter table participants
  add column notify_lang text;

alter table organizer_contacts
  add column notify_lang text;

-- The web server may write and read the language, and the notification sender may read it. The operator
-- console is given no access.
grant insert (notify_lang) on participants to cva_api;
grant update (notify_lang) on participants to cva_api;
grant select (notify_lang) on participants to cva_api, cva_notification_worker;

grant insert (notify_lang) on organizer_contacts to cva_api;
grant update (notify_lang) on organizer_contacts to cva_api;
grant select (notify_lang) on organizer_contacts to cva_api, cva_notification_worker;

-- Down Migration

revoke insert (notify_lang), update (notify_lang), select (notify_lang) on participants from cva_api;
revoke select (notify_lang) on participants from cva_notification_worker;
revoke insert (notify_lang), update (notify_lang), select (notify_lang) on organizer_contacts from cva_api;
revoke select (notify_lang) on organizer_contacts from cva_notification_worker;

alter table participants drop column notify_lang;
alter table organizer_contacts drop column notify_lang;
