-- Adds how far each member has read the feed, the organizers' room and the support chat, as three times on
-- their row.
-- Up Migration

alter table participants
  add column read_feed_at timestamptz,
  add column read_room_at timestamptz,
  add column read_support_at timestamptz;

-- The web server may read and write these times. The notification sender and the operator console are
-- given no access.
grant select (read_feed_at, read_room_at, read_support_at) on participants to cva_api;
grant insert (read_feed_at, read_room_at, read_support_at) on participants to cva_api;
grant update (read_feed_at, read_room_at, read_support_at) on participants to cva_api;

-- Down Migration

revoke select (read_feed_at, read_room_at, read_support_at) on participants from cva_api;
revoke insert (read_feed_at, read_room_at, read_support_at) on participants from cva_api;
revoke update (read_feed_at, read_room_at, read_support_at) on participants from cva_api;

alter table participants
  drop column read_feed_at,
  drop column read_room_at,
  drop column read_support_at;
