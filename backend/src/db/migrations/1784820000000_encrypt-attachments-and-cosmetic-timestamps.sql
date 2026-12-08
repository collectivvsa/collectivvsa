-- Moves attachment details (image type, file name and size), blocklist labels, and the times of
-- agreements, attachments, meeting answers, pledges and blocklist entries into columns encrypted under the
-- group's content key.
-- Up Migration

alter table post_images add column mime_type_enc  bytea;
alter table post_images add column created_at_enc  bytea;
alter table post_images drop column mime_type;
alter table post_images drop column created_at;

alter table post_files add column file_name_enc  bytea;
alter table post_files add column byte_size_enc  bytea;
alter table post_files add column created_at_enc  bytea;
alter table post_files drop column file_name;
alter table post_files drop column byte_size;
alter table post_files drop column created_at;

alter table post_agreements add column created_at_enc bytea;
alter table post_agreements drop column created_at;

alter table meeting_commitments add column committed_at_enc bytea;
-- On meeting answers and pledges, the operator console may read only the encrypted time, enough to count
-- rows.
grant select (committed_at_enc) on meeting_commitments to cva_admin;
alter table meeting_commitments drop column committed_at;

alter table authorization_pledges add column pledged_at_enc bytea;
grant select (pledged_at_enc) on authorization_pledges to cva_admin;
alter table authorization_pledges drop column pledged_at;

alter table initiative_email_blocklist add column label_enc      bytea;
alter table initiative_email_blocklist add column created_at_enc  bytea;
alter table initiative_email_blocklist drop column label;
alter table initiative_email_blocklist drop column created_at;

-- Down Migration

alter table initiative_email_blocklist add column label      text;
alter table initiative_email_blocklist add column created_at timestamptz not null default now();
alter table initiative_email_blocklist drop column created_at_enc;
alter table initiative_email_blocklist drop column label_enc;

alter table authorization_pledges add column pledged_at timestamptz not null default now();
grant select (pledged_at) on authorization_pledges to cva_admin;
revoke select (pledged_at_enc) on authorization_pledges from cva_admin;
alter table authorization_pledges drop column pledged_at_enc;

alter table meeting_commitments add column committed_at timestamptz not null default now();
grant select (committed_at) on meeting_commitments to cva_admin;
revoke select (committed_at_enc) on meeting_commitments from cva_admin;
alter table meeting_commitments drop column committed_at_enc;

alter table post_agreements add column created_at timestamptz not null default now();
alter table post_agreements drop column created_at_enc;

alter table post_files add column file_name  text;
alter table post_files add column byte_size  integer;
alter table post_files add column created_at timestamptz not null default now();
alter table post_files drop column created_at_enc;
alter table post_files drop column byte_size_enc;
alter table post_files drop column file_name_enc;

alter table post_images add column mime_type  text;
alter table post_images add column created_at timestamptz not null default now();
alter table post_images drop column created_at_enc;
alter table post_images drop column mime_type_enc;
