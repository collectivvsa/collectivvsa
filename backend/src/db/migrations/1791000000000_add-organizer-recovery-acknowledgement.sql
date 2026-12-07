-- Up Migration

alter table organizer_credentials
  add column recovery_code_acknowledged boolean not null default false;

grant select (recovery_code_acknowledged) on organizer_credentials to cva_api;
grant insert (recovery_code_acknowledged) on organizer_credentials to cva_api;
grant update (recovery_code_acknowledged) on organizer_credentials to cva_api;

-- Down Migration

revoke select (recovery_code_acknowledged) on organizer_credentials from cva_api;
revoke insert (recovery_code_acknowledged) on organizer_credentials from cva_api;
revoke update (recovery_code_acknowledged) on organizer_credentials from cva_api;

alter table organizer_credentials
  drop column recovery_code_acknowledged;
