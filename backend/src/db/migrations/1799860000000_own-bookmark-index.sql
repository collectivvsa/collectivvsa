-- Keeps the list of posts a member has privately bookmarked as one value encrypted with the group's
-- content key, so their own bookmarks are found without a fingerprint for every bookmarked post.
-- Up Migration

alter table participants add column bookmark_posts_enc bytea;

grant select (bookmark_posts_enc) on participants to cva_api;
grant update (bookmark_posts_enc) on participants to cva_api;

-- Down Migration

revoke update (bookmark_posts_enc) on participants from cva_api;
revoke select (bookmark_posts_enc) on participants from cva_api;
alter table participants drop column bookmark_posts_enc;
