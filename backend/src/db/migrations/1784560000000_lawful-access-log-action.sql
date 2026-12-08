-- Lets the legal-request log record freezes and unfreezes as well as exports, in a new action column.
-- Up Migration
alter table lawful_access_log add column action text not null default 'export';
alter table lawful_access_log alter column record_counts drop not null;
alter table lawful_access_log alter column payload_sha256 drop not null;

-- Down Migration
delete from lawful_access_log where action <> 'export' or record_counts is null or payload_sha256 is null;
alter table lawful_access_log alter column payload_sha256 set not null;
alter table lawful_access_log alter column record_counts set not null;
alter table lawful_access_log drop column action;
