-- Moves a member's sign-in method and signup confirmations (age, location, terms version) into one column
-- encrypted under the group's content key (signup_meta_enc), and drops the plain columns.
-- Up Migration

alter table participants add column signup_meta_enc bytea;

-- Grants the web server read access to the new column.
grant select (signup_meta_enc) on participants to cva_api;

revoke select (age_attested_at, us_attested_at, terms_version, terms_accepted_at) on participants from cva_api;
alter table participants drop column identity_method;
alter table participants drop column age_attested_at;
alter table participants drop column us_attested_at;
alter table participants drop column terms_version;
alter table participants drop column terms_accepted_at;

-- Down Migration

alter table participants add column identity_method text
  check (identity_method in ('sso_google', 'sso_microsoft', 'email_code'));
alter table participants add column age_attested_at   timestamptz;
alter table participants add column us_attested_at    timestamptz;
alter table participants add column terms_version     text;
alter table participants add column terms_accepted_at timestamptz;
grant select (identity_method, age_attested_at, us_attested_at, terms_version, terms_accepted_at) on participants to cva_api;
revoke select (signup_meta_enc) on participants from cva_api;
alter table participants drop column signup_meta_enc;
