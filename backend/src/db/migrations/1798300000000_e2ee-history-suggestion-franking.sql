-- Up Migration

alter table document_suggestions add column franking_tags text;

-- Down Migration

alter table document_suggestions drop column if exists franking_tags;
