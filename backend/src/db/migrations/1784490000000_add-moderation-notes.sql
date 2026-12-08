-- Adds the operator's private notes on reports and on support threads, found only by handle.
-- Up Migration

-- The operator console may also read the operator note on a report, and may change only that column.
alter table reports add column admin_note text;
grant select (admin_note) on reports to cva_admin;
grant update (admin_note) on reports to cva_admin;

-- One row per support thread with an operator note, deleted with the thread.
create table support_notes (
  handle     uuid primary key references support_conversations(handle) on delete cascade,
  note       text not null default '',
  updated_at timestamptz not null default now()
);
-- The web server and the operator console may read, add and change support notes.
grant select, insert, update on support_notes to cva_api;
grant select, insert, update on support_notes to cva_admin;

-- Down Migration

drop table if exists support_notes;
alter table reports drop column if exists admin_note;
