-- Records when the mail provider has permanently refused a stored notification address, a member's or the
-- organizer's. Updates to it stop and the address stays on file, so its owner can be told and replace it.
-- Up Migration

alter table participants
  add column notify_email_undeliverable_at timestamptz;

alter table organizer_contacts
  add column notify_email_undeliverable_at timestamptz;

-- The notification sender records the refusal, finding the row by the encrypted address it just read,
-- since it cannot read member ids. The web server shows the mark and clears it when a new address is set.
grant select (notify_email_undeliverable_at) on participants to cva_api, cva_notification_worker;
grant update (notify_email_undeliverable_at) on participants to cva_api, cva_notification_worker;

grant select (notify_email_undeliverable_at) on organizer_contacts to cva_api, cva_notification_worker;
grant update (notify_email_undeliverable_at) on organizer_contacts to cva_api, cva_notification_worker;

-- The notification sender may also change the updates switch, which it uses to turn updates off.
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
