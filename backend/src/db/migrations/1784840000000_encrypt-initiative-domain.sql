-- Up Migration
alter table initiatives add column domain_enc bytea;
alter table initiatives drop column domain;

-- Down Migration
alter table initiatives add column domain text not null default '';
alter table initiatives alter column domain drop default;
alter table initiatives drop column domain_enc;
