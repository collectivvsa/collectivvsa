-- Adds 'copyright' to the reasons a report can give, by replacing the check on the reason column.
-- Up Migration
do $$
declare
  c text;
begin
  select conname into strict c
  from pg_constraint
  where conrelid = 'reports'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%illegal_csam%';
  execute format('alter table reports drop constraint %I', c);
end
$$;

alter table reports add constraint reports_reason_check
  check (reason in ('illegal_csam', 'illegal_other', 'copyright', 'harassment', 'spam', 'other'));

-- Down Migration
update reports set reason = 'illegal_other' where reason = 'copyright';

do $$
declare
  c text;
begin
  select conname into strict c
  from pg_constraint
  where conrelid = 'reports'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%illegal_csam%';
  execute format('alter table reports drop constraint %I', c);
end
$$;

alter table reports add constraint reports_reason_check
  check (reason in ('illegal_csam', 'illegal_other', 'harassment', 'spam', 'other'));
