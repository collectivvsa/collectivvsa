-- Adds the fingerprint of the key a suggestion's writer sealed it with, encrypted under the group's
-- content key. A sealed suggestion is one envelope that only the organizing team and its writer can open.
-- Up Migration

alter table document_suggestions add column author_key_enc bytea;

-- Down Migration

alter table document_suggestions drop column if exists author_key_enc;
