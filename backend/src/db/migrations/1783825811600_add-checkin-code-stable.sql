-- Stores the group's current check-in code itself in place of its argon2 hash, so the organizer can show
-- the same code again.
-- Up Migration

alter table initiatives add column checkin_code text;
alter table initiatives drop column checkin_code_hash;

-- Down Migration

alter table initiatives add column checkin_code_hash text;
alter table initiatives drop column checkin_code;
