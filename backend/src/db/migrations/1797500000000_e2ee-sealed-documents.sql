-- Adds whether a document, and each suggestion on it, was sealed in the browser with the group key or the
-- Verified chat's key. The stored text is also encrypted under the group's content key.
-- Up Migration

alter table documents add column text_sealed boolean not null default false;
alter table document_suggestions add column text_sealed boolean not null default false;

-- Down Migration

alter table document_suggestions drop column if exists text_sealed;
alter table documents drop column if exists text_sealed;
