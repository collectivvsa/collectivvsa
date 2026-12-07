-- Up Migration
alter table posts add column reply_to_post_id uuid references posts(id) on delete set null;
create index posts_reply_to_post_id_idx on posts (reply_to_post_id);

-- Down Migration
drop index if exists posts_reply_to_post_id_idx;
alter table posts drop column if exists reply_to_post_id;
