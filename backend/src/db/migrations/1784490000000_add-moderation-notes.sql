-- Up Migration

alter table reports add column admin_note text;
grant select (admin_note) on reports to cva_admin;
grant update (admin_note) on reports to cva_admin;

create table support_notes (
  handle     uuid primary key references support_conversations(handle) on delete cascade,
  note       text not null default '',
  updated_at timestamptz not null default now()
);
grant select, insert, update on support_notes to cva_api;
grant select, insert, update on support_notes to cva_admin;

-- Down Migration

drop table if exists support_notes;
alter table reports drop column if exists admin_note;
