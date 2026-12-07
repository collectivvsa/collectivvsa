-- Up Migration

alter table posts add column automated boolean not null default false;

-- Down Migration

alter table posts drop column automated;
