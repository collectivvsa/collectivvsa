-- Adds shared documents and members' suggested edits, with their text encrypted under the group's content
-- key.
-- Up Migration
-- One row per shared document in a group, with its title and body encrypted (title_enc, body_enc) and a
-- version.
create table documents (
  id            uuid        primary key default gen_random_uuid(),
  initiative_id text        not null references initiatives(id) on delete cascade,
  title_enc     bytea       not null,
  body_enc      bytea       not null,
  version       int         not null default 1,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index documents_initiative_created_idx on documents (initiative_id, created_at desc);

-- One row per suggested edit, with the proposed text and an optional note encrypted. It is deleted with
-- its document, its group, or the member who made it.
create table document_suggestions (
  id                       uuid        primary key default gen_random_uuid(),
  document_id              uuid        not null references documents(id) on delete cascade,
  initiative_id            text        not null references initiatives(id) on delete cascade,
  suggester_participant_id uuid        references participants(id) on delete cascade,
  proposed_body_enc        bytea       not null,
  note_enc                 bytea,
  base_version             int         not null,
  status                   text        not null default 'open' check (status in ('open', 'accepted', 'dismissed')),
  created_at               timestamptz not null default now(),
  resolved_at              timestamptz
);
create index document_suggestions_document_idx    on document_suggestions (document_id, created_at);
create index document_suggestions_initiative_idx  on document_suggestions (initiative_id);
create index document_suggestions_suggester_idx   on document_suggestions (suggester_participant_id);

-- The web server may read and write documents and suggestions. The operator console is given no access.
grant select, insert, update, delete on documents to cva_api;
grant select, insert, update, delete on document_suggestions to cva_api;

-- Down Migration
revoke all privileges on document_suggestions from cva_api;
revoke all privileges on documents from cva_api;
drop table if exists document_suggestions;
drop table if exists documents;
