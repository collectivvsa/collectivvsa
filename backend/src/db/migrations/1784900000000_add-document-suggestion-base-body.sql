-- Up Migration
alter table document_suggestions add column base_body_enc bytea;

-- Down Migration
alter table document_suggestions drop column if exists base_body_enc;
