-- Up Migration

alter table posts add column closes_at timestamptz;

-- Down Migration

alter table posts drop column closes_at;