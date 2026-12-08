-- Adds web push subscriptions: one row per device on which a member or organizer turned notifications on.
-- The endpoint and keys are stored encrypted (subscription_enc), with only a SHA-256 hash of the endpoint
-- in the clear.
-- Up Migration

create table push_subscriptions (
  id                uuid primary key default gen_random_uuid(),
  initiative_id     text not null references initiatives(id) on delete cascade,
  participant_id    uuid references participants(id) on delete cascade,
  owner_role        text not null check (owner_role in ('participant', 'organizer')),
  endpoint_hash     text not null,
  subscription_enc  bytea not null,
  created_at        timestamptz not null default now()
);

create unique index push_subscriptions_participant_uniq
  on push_subscriptions (participant_id, endpoint_hash)
  where participant_id is not null;
create unique index push_subscriptions_organizer_uniq
  on push_subscriptions (initiative_id, endpoint_hash)
  where owner_role = 'organizer';

-- The web server may add and delete subscriptions, and read every column except the encrypted one.
grant insert, delete on push_subscriptions to cva_api;
grant select (id, initiative_id, participant_id, owner_role, endpoint_hash, created_at)
  on push_subscriptions to cva_api;

-- The notification sender may read every column, to decrypt and send, and may delete a subscription the
-- push service reports as gone.
grant select, delete on push_subscriptions to cva_notification_worker;

-- Down Migration

revoke all privileges on push_subscriptions from cva_api;
revoke all privileges on push_subscriptions from cva_notification_worker;
drop table if exists push_subscriptions;
