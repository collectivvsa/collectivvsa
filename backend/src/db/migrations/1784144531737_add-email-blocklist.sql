-- Adds the join blocklist for groups that sign in by email code: one row per blocked address, stored only
-- as an identity fingerprint, never the address, with an optional label written by the organizer.
-- Up Migration

create table initiative_email_blocklist (
  id            uuid primary key default gen_random_uuid(),
  initiative_id text not null references initiatives(id) on delete cascade,
  email_digest  text not null,
  label         text,
  created_at    timestamptz not null default now(),
  unique (initiative_id, email_digest)
);
create index initiative_email_blocklist_initiative_idx on initiative_email_blocklist (initiative_id);

-- The web server may read, add and delete blocklist entries, but not change one.
grant select, insert, delete on initiative_email_blocklist to cva_api;

-- Down Migration

revoke all privileges on initiative_email_blocklist from cva_api;
drop table initiative_email_blocklist;
