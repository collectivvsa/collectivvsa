-- Records on each deletion marker which channel the post was in: the general feed or the organizers' room.
-- Up Migration

alter table post_deletions add column audience text not null default 'all'
  check (audience in ('all', 'leads'));

-- Down Migration

alter table post_deletions drop column audience;
