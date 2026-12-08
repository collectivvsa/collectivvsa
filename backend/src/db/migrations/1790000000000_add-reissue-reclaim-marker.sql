-- Adds reclaimed_at, the last time a new organizer's key was issued again after a takeover, so a repeat
-- within a short wait can be refused.
-- Up Migration

alter table organizer_key_reissues add column reclaimed_at timestamptz;

-- Down Migration

alter table organizer_key_reissues drop column reclaimed_at;
