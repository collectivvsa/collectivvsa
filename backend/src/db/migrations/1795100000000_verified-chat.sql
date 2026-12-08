-- Adds the Verified chat, a channel for the organizing team and the members it verified in person, as a
-- third audience for posts. Who is verified is not stored here.
-- Up Migration

-- A post, and the record of a deleted post, may be for everyone, for the organizers, or for verified
-- members.
alter table posts drop constraint posts_audience_check;
alter table posts add constraint posts_audience_check check (audience in ('all', 'leads', 'verified'));

alter table post_deletions drop constraint post_deletions_audience_check;
alter table post_deletions add constraint post_deletions_audience_check check (audience in ('all', 'leads', 'verified'));

-- How far the member has read the Verified chat, and when they last cleared its note of posts that mention
-- them, as plain timestamps. Only the web server may read or set them.
alter table participants add column read_verified_at timestamptz;
alter table participants add column refs_verified_at timestamptz;
grant select (read_verified_at, refs_verified_at), insert (read_verified_at, refs_verified_at), update (read_verified_at, refs_verified_at) on participants to cva_api;

-- Down Migration

revoke select (read_verified_at, refs_verified_at), insert (read_verified_at, refs_verified_at), update (read_verified_at, refs_verified_at) on participants from cva_api;
alter table participants drop column refs_verified_at;
alter table participants drop column read_verified_at;

delete from post_deletions where audience = 'verified';
alter table post_deletions drop constraint post_deletions_audience_check;
alter table post_deletions add constraint post_deletions_audience_check check (audience in ('all', 'leads'));

delete from posts where audience = 'verified';
alter table posts drop constraint posts_audience_check;
alter table posts add constraint posts_audience_check check (audience in ('all', 'leads'));
