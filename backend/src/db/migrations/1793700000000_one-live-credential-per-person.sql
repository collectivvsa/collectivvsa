-- Allows one live organizer credential per member at a time rather than one ever, so a retired credential
-- kept as a record does not stop that member holding the seat again.
-- Up Migration

alter table organizer_credentials drop constraint organizer_credentials_participant_id_key;
create unique index organizer_credentials_live_participant_uniq
  on organizer_credentials (participant_id)
  where revoked_at is null;

-- Down Migration

drop index if exists organizer_credentials_live_participant_uniq;
alter table organizer_credentials add constraint organizer_credentials_participant_id_key unique (participant_id);
