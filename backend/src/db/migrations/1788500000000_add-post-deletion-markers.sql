-- Adds deletion markers: one row per post deleted by an organizer or co-organizer, holding only who
-- deleted it and where it sat in the feed, never its content or its author.
-- Up Migration

create table post_deletions (
  id                       uuid primary key default gen_random_uuid(),
  initiative_id            text not null references initiatives(id) on delete cascade,
  deleted_by_participant_id uuid references participants(id) on delete set null,
  post_created_at          timestamptz not null,
  created_at               timestamptz not null default now()
);

comment on table post_deletions is
  'One row per lead deletion of a post they did not write: who deleted, and where it sat. Never the content. Read by the main organizer only; the row is removed when they dismiss it.';

create index post_deletions_initiative_idx on post_deletions (initiative_id, post_created_at desc);
create index post_deletions_deleted_by_idx on post_deletions (deleted_by_participant_id)
  where deleted_by_participant_id is not null;

-- The web server may read, add and delete markers. The operator console is given no access.
grant select, insert, delete on post_deletions to cva_api;

-- Down Migration

drop index post_deletions_deleted_by_idx;
drop index post_deletions_initiative_idx;
drop table post_deletions;
