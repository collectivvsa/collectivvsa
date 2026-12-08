-- Adds plain franking tags, for the proposal and the note, to a suggested edit an organizer's app
-- re-sealed from the history. The server checks them against the plain words before replacing them, and
-- readers' apps check against them.
-- Up Migration

alter table document_suggestions add column franking_tags text;

-- Down Migration

alter table document_suggestions drop column if exists franking_tags;
