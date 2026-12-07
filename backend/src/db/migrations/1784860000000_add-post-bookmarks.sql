-- Up Migration
create table post_bookmarks (
  post_id              uuid        not null references posts(id) on delete cascade,
  scope                text        not null check (scope in ('private', 'global')),
  owner_role           text        not null check (owner_role in ('organizer', 'participant')),
  owner_participant_id uuid        references participants(id) on delete cascade,
  name_enc             bytea       not null,
  created_at           timestamptz not null default now(),
  constraint post_bookmarks_global_is_organizer check (scope = 'private' or owner_role = 'organizer'),
  constraint post_bookmarks_owner_shape check ((owner_role = 'participant') = (owner_participant_id is not null))
);
create unique index post_bookmarks_participant_uniq on post_bookmarks (post_id, owner_participant_id) where owner_role = 'participant';
create unique index post_bookmarks_org_private_uniq on post_bookmarks (post_id) where owner_role = 'organizer' and scope = 'private';
create unique index post_bookmarks_global_uniq      on post_bookmarks (post_id) where scope = 'global';
create index post_bookmarks_post_id_idx              on post_bookmarks (post_id);
create index post_bookmarks_owner_participant_id_idx on post_bookmarks (owner_participant_id);
grant select, insert, update, delete on post_bookmarks to cva_api;

-- Down Migration
revoke all privileges on post_bookmarks from cva_api;
drop table if exists post_bookmarks;
