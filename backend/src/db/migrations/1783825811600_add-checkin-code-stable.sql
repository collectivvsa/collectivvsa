-- Up Migration

alter table initiatives add column checkin_code text;
alter table initiatives drop column checkin_code_hash;

-- Down Migration

alter table initiatives add column checkin_code_hash text;
alter table initiatives drop column checkin_code;
