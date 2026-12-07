-- Up Migration

create table reports (
  handle                  uuid primary key default gen_random_uuid(),
  initiative_id           text not null references initiatives(id) on delete cascade,
  reporter_participant_id uuid references participants(id) on delete cascade,
  reporter_role           text not null check (reporter_role in ('participant', 'organizer')),
  post_id                 uuid references posts(id) on delete set null,
  author_participant_id   uuid references participants(id) on delete set null,
  reason                  text not null check (reason in ('illegal_csam', 'illegal_other', 'harassment', 'spam', 'other')),
  note                    text,
  snapshot_kind           text not null,
  snapshot_body           text not null,
  status                  text not null default 'open' check (status in ('open', 'resolved')),
  resolution              text,
  created_at              timestamptz not null default now(),
  resolved_at             timestamptz
);

create unique index reports_participant_post_uniq
  on reports (post_id, reporter_participant_id)
  where reporter_participant_id is not null;
create unique index reports_organizer_post_uniq
  on reports (post_id, initiative_id)
  where reporter_role = 'organizer';
create index reports_status_created_idx on reports (status, created_at desc);

grant select, insert, update, delete on reports to cva_api;

grant select (handle, reason, note, snapshot_kind, snapshot_body, status, resolution, created_at, resolved_at)
  on reports to cva_admin;

-- Down Migration

revoke all privileges on reports from cva_admin;
revoke all privileges on reports from cva_api;
drop table if exists reports;
