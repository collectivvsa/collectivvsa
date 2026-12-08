-- Lets members and organizers choose email, phone, both or neither for notifications: a flag and an
-- encrypted value per channel replace the single method and value.
-- Up Migration

alter table participants
  add column notify_email     boolean not null default false,
  add column notify_phone     boolean not null default false,
  add column notify_email_enc bytea,
  add column notify_phone_enc bytea;

alter table organizer_contacts
  add column notify_email     boolean not null default false,
  add column notify_phone     boolean not null default false,
  add column notify_email_enc bytea,
  add column notify_phone_enc bytea;

-- Moves each existing contact to its channel's column unchanged.
update participants
   set notify_email = true, notify_email_enc = notify_value_enc
 where notify_method = 'email' and notify_value_enc is not null;
update participants
   set notify_phone = true, notify_phone_enc = notify_value_enc
 where notify_method = 'phone' and notify_value_enc is not null;

update organizer_contacts
   set notify_email = true, notify_email_enc = notify_value_enc
 where notify_method = 'email' and notify_value_enc is not null;
update organizer_contacts
   set notify_phone = true, notify_phone_enc = notify_value_enc
 where notify_method = 'phone' and notify_value_enc is not null;

-- The web server may write the flags and encrypted values but read only the flags. The operator console
-- may read only the members' flags. The notification sender may read flags and values.
grant insert (notify_email, notify_phone, notify_email_enc, notify_phone_enc) on participants to cva_api;
grant update (notify_email, notify_phone, notify_email_enc, notify_phone_enc) on participants to cva_api;
grant select (notify_email, notify_phone) on participants to cva_api;
grant select (notify_email, notify_phone) on participants to cva_admin;
grant select (notify_email, notify_phone, notify_email_enc, notify_phone_enc) on participants to cva_notification_worker;

grant update (notify_email, notify_phone, notify_email_enc, notify_phone_enc) on organizer_contacts to cva_api;
grant select (notify_email, notify_phone) on organizer_contacts to cva_api;

alter table participants       drop column notify_method, drop column notify_value_enc;
alter table organizer_contacts drop column notify_method, drop column notify_value_enc;

-- Down Migration

alter table participants
  add column notify_method    text not null default 'none' check (notify_method in ('none', 'email', 'phone')),
  add column notify_value_enc bytea;
alter table organizer_contacts
  add column notify_method    text not null default 'none' check (notify_method in ('none', 'email', 'phone')),
  add column notify_value_enc bytea;

update participants
   set notify_method = 'phone', notify_value_enc = notify_phone_enc
 where notify_phone and notify_phone_enc is not null;
update participants
   set notify_method = 'email', notify_value_enc = notify_email_enc
 where notify_email and notify_email_enc is not null;
update organizer_contacts
   set notify_method = 'phone', notify_value_enc = notify_phone_enc
 where notify_phone and notify_phone_enc is not null;
update organizer_contacts
   set notify_method = 'email', notify_value_enc = notify_email_enc
 where notify_email and notify_email_enc is not null;

grant insert (notify_method, notify_value_enc) on participants to cva_api;
grant update (notify_method, notify_value_enc) on participants to cva_api;
grant select (notify_method) on participants to cva_api;
grant select (notify_method) on participants to cva_admin;
grant select (notify_method, notify_value_enc) on participants to cva_notification_worker;
grant update (notify_method, notify_value_enc) on organizer_contacts to cva_api;
grant select (notify_method) on organizer_contacts to cva_api;

alter table participants       drop column notify_email, drop column notify_phone, drop column notify_email_enc, drop column notify_phone_enc;
alter table organizer_contacts drop column notify_email, drop column notify_phone, drop column notify_email_enc, drop column notify_phone_enc;
