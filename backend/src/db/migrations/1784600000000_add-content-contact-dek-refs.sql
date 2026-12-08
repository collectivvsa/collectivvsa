-- Gives each group two key references, one to its content key and one to its contact key, in place of the
-- single key reference, and drops the production key table.
-- Up Migration

alter table initiatives add column content_dek_ref text;
alter table initiatives add column contact_dek_ref text;

-- Existing groups use their one key for both references.
update initiatives set content_dek_ref = kms_dek_id, contact_dek_ref = kms_dek_id;

alter table initiatives alter column content_dek_ref set not null;
alter table initiatives alter column contact_dek_ref set not null;
alter table initiatives drop column kms_dek_id;

drop table initiative_deks;

-- Down Migration

create table initiative_deks (
  id           text primary key,
  wrapped_dek  bytea,
  created_at   timestamptz not null default now(),
  destroyed_at timestamptz
);
grant select, insert on initiative_deks to cva_api;
grant select on initiative_deks to cva_notification_worker;
grant select (id, destroyed_at), update (wrapped_dek, destroyed_at) on initiative_deks to cva_close_worker;

alter table initiatives add column kms_dek_id text;
update initiatives set kms_dek_id = contact_dek_ref;
alter table initiatives alter column kms_dek_id set not null;
alter table initiatives drop column content_dek_ref;
alter table initiatives drop column contact_dek_ref;
