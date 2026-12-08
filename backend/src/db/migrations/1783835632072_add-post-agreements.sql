-- Adds "agree" reactions: one row per member who agreed with a post, at most one per member and post.
-- Up Migration

create table post_agreements (
  post_id        uuid not null references posts(id) on delete cascade,
  participant_id uuid not null references participants(id) on delete cascade,
  created_at     timestamptz not null default now(),
  primary key (post_id, participant_id)
);

create index post_agreements_post_id_idx on post_agreements (post_id);

-- The web server may read, add and delete agreements, but not change one.
grant select, insert, delete on post_agreements to cva_api;

-- Down Migration

revoke all privileges on post_agreements from cva_api;
drop table post_agreements;
