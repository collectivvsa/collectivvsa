-- Lets the web server change which member and role a push subscription belongs to, so an organizer
-- handover moves the outgoing organizer's devices with them. It cannot read or change the encrypted
-- subscription.
-- Up Migration

grant update (owner_role, participant_id) on push_subscriptions to cva_api;

-- Down Migration

revoke update (owner_role, participant_id) on push_subscriptions from cva_api;
