-- Adds reports of feed posts for the operator to review. Who reported, which post, its author and the
-- group are kept in columns the operator console cannot read.
-- Up Migration

-- One row per report: the group, the reporter, the post and its author, a reason and note, and a copy of
-- the reported text. A report is deleted with its group or its reporter.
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

-- The web server may read and write reports.
grant select, insert, update, delete on reports to cva_api;

-- The operator console may read only the handle, reason, note, copied text, status and times, never who
-- reported, which post, its author or the group.
grant select (handle, reason, note, snapshot_kind, snapshot_body, status, resolution, created_at, resolved_at)
  on reports to cva_admin;

-- Down Migration

revoke all privileges on reports from cva_admin;
revoke all privileges on reports from cva_api;
drop table if exists reports;
