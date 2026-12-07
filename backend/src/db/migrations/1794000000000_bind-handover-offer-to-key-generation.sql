-- Up Migration

alter table organizer_handover_offers add column from_auth_generation integer;

-- Down Migration

alter table organizer_handover_offers drop column if exists from_auth_generation;
