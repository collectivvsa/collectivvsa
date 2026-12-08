-- Adds a hash version to each legal-request log row. Version 2 rows include the attempt id in their chain
-- hash.
-- Up Migration

alter table lawful_access_log add column hash_version int not null default 1;

-- Down Migration

do $$
begin
  if exists (select 1 from lawful_access_log where hash_version >= 2) then
    raise exception
      'refusing to drop lawful_access_log.hash_version: % v2+ row(s) exist. Dropping the per-row hash discriminator would permanently break tamper-evident chain verification (audit round 22). This rollback is only safe on a fresh deploy with no v2 lawful-access entries.',
      (select count(*) from lawful_access_log where hash_version >= 2);
  end if;
end $$;
alter table lawful_access_log drop column hash_version;
