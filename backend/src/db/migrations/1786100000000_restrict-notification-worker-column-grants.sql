-- Limits the notification sender to the columns it needs to deliver notifications.
-- Up Migration

-- On members, it may read only the group reference, the contact method and the encrypted contact.
revoke select on participants from cva_notification_worker;
grant select (initiative_id, notify_method, notify_value_enc) on participants to cva_notification_worker;

-- On groups, it may read only the id, the contact key reference and the freeze and legal hold flags, never
-- the content key reference or any content.
revoke select on initiatives from cva_notification_worker;
grant select (id, contact_dek_ref, frozen, legal_hold) on initiatives to cva_notification_worker;

-- Down Migration

revoke select (initiative_id, notify_method, notify_value_enc) on participants from cva_notification_worker;
grant select on participants to cva_notification_worker;

revoke select (id, contact_dek_ref, frozen, legal_hold) on initiatives from cva_notification_worker;
grant select on initiatives to cva_notification_worker;
