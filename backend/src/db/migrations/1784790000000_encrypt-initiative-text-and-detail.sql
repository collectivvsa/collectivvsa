-- Encrypts the group's title, description and a bundle of smaller details (check-in code, organizer
-- display name and avatar, end times and more) under the group's content key, and drops the plain columns.
-- The dates and status the server schedules by stay plain.
-- Up Migration

alter table initiatives add column title_enc       bytea;
alter table initiatives add column description_enc  bytea;
alter table initiatives add column detail_meta_enc  bytea;

alter table initiatives drop column title;
alter table initiatives drop column description;
alter table initiatives drop column entra_tenant_id;
alter table initiatives drop column strike_end;
alter table initiatives drop column meeting_end;
alter table initiatives drop column checkin_started_at;
alter table initiatives drop column estimated_unit_size;
alter table initiatives drop column checkin_code;
alter table initiatives drop column organizer_avatar;
alter table initiatives drop column organizer_username;
alter table initiatives drop column organizer_emblem;

-- Down Migration

alter table initiatives add column title              text;
alter table initiatives add column description        text;
alter table initiatives add column entra_tenant_id    text;
alter table initiatives add column strike_end         timestamptz;
alter table initiatives add column meeting_end        timestamptz;
alter table initiatives add column checkin_started_at timestamptz;
alter table initiatives add column estimated_unit_size integer
  check (estimated_unit_size is null or estimated_unit_size > 0);
alter table initiatives add column checkin_code       text;
alter table initiatives add column organizer_avatar   text;
alter table initiatives add column organizer_username text;
alter table initiatives add column organizer_emblem   text;

alter table initiatives drop column detail_meta_enc;
alter table initiatives drop column description_enc;
alter table initiatives drop column title_enc;
