-- Up Migration

alter table organizer_key_reissues add column reclaimed_at timestamptz;

-- Down Migration

alter table organizer_key_reissues drop column reclaimed_at;
