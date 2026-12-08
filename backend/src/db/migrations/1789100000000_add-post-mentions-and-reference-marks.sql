-- Adds post mentions, and the times each member last dismissed the note about posts that mention or answer
-- them.
-- Up Migration

-- One row per member named in a post. The link is stored in plain text, the post's text is not. It is
-- deleted with the post or the member.
create table post_mentions (
  post_id        uuid not null references posts(id) on delete cascade,
  participant_id uuid not null references participants(id) on delete cascade,
  primary key (post_id, participant_id)
);
create index post_mentions_participant_id_idx on post_mentions (participant_id);

-- The web server may read, add and delete mentions. The operator console and the notification sender get
-- none.
grant select, insert, delete on post_mentions to cva_api;

-- The times each member last dismissed that note, in the feed and in the organizers' room.
alter table participants
  add column refs_feed_at timestamptz,
  add column refs_room_at timestamptz;

-- The web server may read and write these times.
grant select (refs_feed_at, refs_room_at) on participants to cva_api;
grant insert (refs_feed_at, refs_room_at) on participants to cva_api;
grant update (refs_feed_at, refs_room_at) on participants to cva_api;

-- Down Migration

revoke select (refs_feed_at, refs_room_at) on participants from cva_api;
revoke insert (refs_feed_at, refs_room_at) on participants from cva_api;
revoke update (refs_feed_at, refs_room_at) on participants from cva_api;

alter table participants
  drop column refs_feed_at,
  drop column refs_room_at;

drop table post_mentions;
