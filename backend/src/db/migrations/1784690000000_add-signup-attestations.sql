-- Records, for every member and organizer, when they confirmed their age and location, and which version
-- of the terms they accepted and when.
-- Up Migration
alter table participants add column age_attested_at   timestamptz;
alter table participants add column us_attested_at    timestamptz;
alter table participants add column terms_version     text;
alter table participants add column terms_accepted_at timestamptz;
-- Grants the web server read access to the members' new columns.
grant select (age_attested_at, us_attested_at, terms_version, terms_accepted_at) on participants to cva_api;

alter table organizer_credentials add column age_attested_at   timestamptz;
alter table organizer_credentials add column us_attested_at    timestamptz;
alter table organizer_credentials add column terms_version     text;
alter table organizer_credentials add column terms_accepted_at timestamptz;

-- Down Migration
alter table organizer_credentials drop column terms_accepted_at;
alter table organizer_credentials drop column terms_version;
alter table organizer_credentials drop column us_attested_at;
alter table organizer_credentials drop column age_attested_at;
revoke select (age_attested_at, us_attested_at, terms_version, terms_accepted_at) on participants from cva_api;
alter table participants drop column terms_accepted_at;
alter table participants drop column terms_version;
alter table participants drop column us_attested_at;
alter table participants drop column age_attested_at;
