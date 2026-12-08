-- Adds when a post was withheld for a copyright notice and when a counter-notice was filed. A withheld
-- post is kept as the same encrypted text until a timed sweep deletes it, and a counter-notice stops the
-- sweep.
-- Up Migration

alter table posts
  add column withheld_at timestamptz,
  add column withheld_counter_notice_at timestamptz;

create index posts_withheld_at_idx on posts (withheld_at) where withheld_at is not null;

-- The web server may read and set both timestamps.
grant select (withheld_at, withheld_counter_notice_at) on posts to cva_api;
grant update (withheld_at, withheld_counter_notice_at) on posts to cva_api;

-- The closing process may read a post's id and these two timestamps, never its content, and may delete
-- posts. It uses this to delete withheld posts whose window has passed without a counter-notice.
grant select (id, withheld_at, withheld_counter_notice_at) on posts to cva_close_worker;
grant delete on posts to cva_close_worker;

-- Down Migration

revoke select (id, withheld_at, withheld_counter_notice_at) on posts from cva_close_worker;
revoke delete on posts from cva_close_worker;
revoke select (withheld_at, withheld_counter_notice_at) on posts from cva_api;
revoke update (withheld_at, withheld_counter_notice_at) on posts from cva_api;

drop index if exists posts_withheld_at_idx;

alter table posts
  drop column withheld_at,
  drop column withheld_counter_notice_at;
