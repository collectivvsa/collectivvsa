-- Up Migration

alter table participants
  add column notify_email_undeliverable_at timestamptz;

alter table organizer_contacts
  add column notify_email_undeliverable_at timestamptz;

grant select (notify_email_undeliverable_at) on participants to cva_api, cva_notification_worker;
grant update (notify_email_undeliverable_at) on participants to cva_api, cva_notification_worker;

grant select (notify_email_undeliverable_at) on organizer_contacts to cva_api, cva_notification_worker;
grant update (notify_email_undeliverable_at) on organizer_contacts to cva_api, cva_notification_worker;

grant update (notify_email_digests) on participants to cva_notification_worker;
grant update (notify_email_digests) on organizer_contacts to cva_notification_worker;

-- Down Migration

revoke update (notify_email_digests) on participants from cva_notification_worker;
revoke update (notify_email_digests) on organizer_contacts from cva_notification_worker;

revoke select (notify_email_undeliverable_at), update (notify_email_undeliverable_at)
  on participants from cva_api, cva_notification_worker;
revoke select (notify_email_undeliverable_at), update (notify_email_undeliverable_at)
  on organizer_contacts from cva_api, cva_notification_worker;

alter table participants drop column notify_email_undeliverable_at;
alter table organizer_contacts drop column notify_email_undeliverable_at;
