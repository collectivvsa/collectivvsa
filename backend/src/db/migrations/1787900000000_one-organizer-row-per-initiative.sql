-- Allows at most one organizer member row per group.
-- Up Migration

create unique index participants_one_organizer_idx on participants (initiative_id) where is_organizer;

-- Down Migration

drop index participants_one_organizer_idx;
