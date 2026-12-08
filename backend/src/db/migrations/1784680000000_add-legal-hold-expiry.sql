-- Adds when a legal hold was placed, when it is due for review, and how many times it was renewed.
-- Up Migration
alter table initiatives add column legal_hold_placed_at  timestamptz;
alter table initiatives add column legal_hold_expires_at timestamptz;
alter table initiatives add column legal_hold_renewals   integer not null default 0;

-- Down Migration
alter table initiatives drop column legal_hold_renewals;
alter table initiatives drop column legal_hold_expires_at;
alter table initiatives drop column legal_hold_placed_at;
