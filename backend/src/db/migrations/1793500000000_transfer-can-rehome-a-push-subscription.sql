-- Up Migration

grant update (owner_role, participant_id) on push_subscriptions to cva_api;

-- Down Migration

revoke update (owner_role, participant_id) on push_subscriptions from cva_api;
