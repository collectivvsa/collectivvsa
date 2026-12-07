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

grant select, insert, delete on initiative_email_blocklist to cva_api;

-- Down Migration

revoke all privileges on initiative_email_blocklist from cva_api;
drop table initiative_email_blocklist;
