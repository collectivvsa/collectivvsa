-- Moves the organizer's signup confirmations into one column encrypted under the group's content key
-- (signup_meta_enc), and drops the plain columns.
-- Up Migration

alter table organizer_credentials add column signup_meta_enc bytea;
alter table organizer_credentials drop column age_attested_at;
alter table organizer_credentials drop column us_attested_at;
alter table organizer_credentials drop column terms_version;
alter table organizer_credentials drop column terms_accepted_at;

-- Down Migration

alter table organizer_credentials add column age_attested_at   timestamptz;
alter table organizer_credentials add column us_attested_at    timestamptz;
alter table organizer_credentials add column terms_version     text;
alter table organizer_credentials add column terms_accepted_at timestamptz;
alter table organizer_credentials drop column signup_meta_enc;
