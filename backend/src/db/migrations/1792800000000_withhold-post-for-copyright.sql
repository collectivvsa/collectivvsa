-- Up Migration

alter table posts
  add column withheld_at timestamptz,
  add column withheld_counter_notice_at timestamptz;

create index posts_withheld_at_idx on posts (withheld_at) where withheld_at is not null;

grant select (withheld_at, withheld_counter_notice_at) on posts to cva_api;
grant update (withheld_at, withheld_counter_notice_at) on posts to cva_api;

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
