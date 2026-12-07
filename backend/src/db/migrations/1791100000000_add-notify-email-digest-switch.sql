-- Up Migration

alter table participants
  add column notify_email_digests boolean not null default true;

alter table organizer_contacts
  add column notify_email_digests boolean not null default true;

grant insert (notify_email_digests) on participants to cva_api;
grant update (notify_email_digests) on participants to cva_api;
grant select (notify_email_digests) on participants to cva_api, cva_notification_worker;

grant insert (notify_email_digests) on organizer_contacts to cva_api;
grant update (notify_email_digests) on organizer_contacts to cva_api;
grant select (notify_email_digests) on organizer_contacts to cva_api, cva_notification_worker;

-- Down Migration

revoke insert (notify_email_digests), update (notify_email_digests), select (notify_email_digests)
  on participants from cva_api;
revoke select (notify_email_digests) on participants from cva_notification_worker;
revoke insert (notify_email_digests), update (notify_email_digests), select (notify_email_digests)
  on organizer_contacts from cva_api;
revoke select (notify_email_digests) on organizer_contacts from cva_notification_worker;

alter table participants drop column notify_email_digests;
alter table organizer_contacts drop column notify_email_digests;
