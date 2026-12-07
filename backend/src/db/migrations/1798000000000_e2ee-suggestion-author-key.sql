-- Up Migration

alter table document_suggestions add column author_key_enc bytea;

-- Down Migration

alter table document_suggestions drop column if exists author_key_enc;
