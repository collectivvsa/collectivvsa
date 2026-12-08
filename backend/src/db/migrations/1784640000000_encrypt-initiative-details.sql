-- Replaces the plain strike and meeting details with ciphertext under the group's content key
-- (strike_details_enc, meeting_details_enc).
-- Up Migration
alter table initiatives add column strike_details_enc bytea;
alter table initiatives add column meeting_details_enc bytea;
alter table initiatives drop column strike_details;
alter table initiatives drop column meeting_details;

-- Down Migration
alter table initiatives add column strike_details text;
alter table initiatives add column meeting_details text;
alter table initiatives drop column strike_details_enc;
alter table initiatives drop column meeting_details_enc;
