-- Lets a member's private bookmark be stored under their keyed fingerprint for that post instead of their
-- member id. Bookmarks from before keep the id until a one-time conversion; the group's shared bookmarks and
-- the organizer's own carry neither.

-- Up Migration

-- The fingerprint, and the rule that a member's private bookmark holds exactly one of the two forms.
alter table post_bookmarks add column owner_link text;
alter table post_bookmarks drop constraint post_bookmarks_owner_shape;
alter table post_bookmarks add constraint post_bookmarks_owner_shape
  check ((owner_role = 'participant') = (owner_participant_id is not null or owner_link is not null));
alter table post_bookmarks add constraint post_bookmarks_one_owner check (owner_participant_id is null or owner_link is null);
create unique index post_bookmarks_link_uniq on post_bookmarks (post_id, owner_link) where owner_link is not null;

-- Down Migration

delete from post_bookmarks where owner_link is not null;
drop index post_bookmarks_link_uniq;
alter table post_bookmarks drop constraint post_bookmarks_one_owner;
alter table post_bookmarks drop constraint post_bookmarks_owner_shape;
alter table post_bookmarks add constraint post_bookmarks_owner_shape check ((owner_role = 'participant') = (owner_participant_id is not null));
alter table post_bookmarks drop column owner_link;
