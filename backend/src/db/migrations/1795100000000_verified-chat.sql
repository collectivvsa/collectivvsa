-- Up Migration

alter table posts drop constraint posts_audience_check;
alter table posts add constraint posts_audience_check check (audience in ('all', 'leads', 'verified'));

alter table post_deletions drop constraint post_deletions_audience_check;
alter table post_deletions add constraint post_deletions_audience_check check (audience in ('all', 'leads', 'verified'));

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
