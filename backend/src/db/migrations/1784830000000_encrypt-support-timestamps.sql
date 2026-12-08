-- Moves the creation time of a support thread and the update time of a support note into columns encrypted
-- under the group's content key.
-- Up Migration

alter table support_conversations add column created_at_enc bytea;
alter table support_conversations drop column created_at;

alter table support_notes add column updated_at_enc bytea;
alter table support_notes drop column updated_at;

-- Down Migration

alter table support_notes add column updated_at timestamptz not null default now();
alter table support_notes drop column updated_at_enc;

alter table support_conversations add column created_at timestamptz not null default now();
alter table support_conversations drop column created_at_enc;
