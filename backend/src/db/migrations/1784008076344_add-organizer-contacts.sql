-- Adds the organizer's optional contact for reminders: one row per group, with the contact stored
-- encrypted (notify_value_enc). The row is deleted with the group.
-- Up Migration

create table organizer_contacts (
  initiative_id     text primary key references initiatives(id) on delete cascade,
  notify_method     text not null default 'none' check (notify_method in ('none', 'email', 'phone')),
  notify_value_enc  bytea
);

-- The web server may add a row and change the method and contact, but may read only the method, never the
-- encrypted contact. The notification sender may read the whole row.
grant insert on organizer_contacts to cva_api;
grant update (notify_method, notify_value_enc) on organizer_contacts to cva_api;
grant select (initiative_id, notify_method) on organizer_contacts to cva_api;
grant select on organizer_contacts to cva_notification_worker;

-- Down Migration

revoke all privileges on organizer_contacts from cva_api;
revoke all privileges on organizer_contacts from cva_notification_worker;
drop table organizer_contacts;
