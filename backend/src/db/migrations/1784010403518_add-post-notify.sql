-- Up Migration

alter table posts add column notify boolean not null default false;

-- Down Migration

alter table posts drop column notify;
