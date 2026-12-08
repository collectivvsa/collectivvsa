-- Adds whether an organizer has confirmed saving their recovery code, so Settings can stop reminding them.
-- It records only their own answer, and it goes back to false when a new code is made.
-- Up Migration

alter table organizer_credentials
  add column recovery_code_acknowledged boolean not null default false;

-- Only the web server may read, add or change it. The operator console and the notification sender cannot.
grant select (recovery_code_acknowledged) on organizer_credentials to cva_api;
grant insert (recovery_code_acknowledged) on organizer_credentials to cva_api;
grant update (recovery_code_acknowledged) on organizer_credentials to cva_api;

-- Down Migration

revoke select (recovery_code_acknowledged) on organizer_credentials from cva_api;
revoke insert (recovery_code_acknowledged) on organizer_credentials from cva_api;
revoke update (recovery_code_acknowledged) on organizer_credentials from cva_api;

alter table organizer_credentials
  drop column recovery_code_acknowledged;
