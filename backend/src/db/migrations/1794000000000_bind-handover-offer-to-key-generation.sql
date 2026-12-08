-- Records the organizer key's version when a handover offer is made. An offer can be accepted only while
-- the key is unchanged, so a recovery of the organizer's key voids it, and an offer without a version is
-- never accepted.
-- Up Migration

alter table organizer_handover_offers add column from_auth_generation integer;

-- Down Migration

alter table organizer_handover_offers drop column if exists from_auth_generation;
