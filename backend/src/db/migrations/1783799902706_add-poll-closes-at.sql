-- Adds an optional closing time to polls. Null means the poll stays open.
-- Up Migration

alter table posts add column closes_at timestamptz;

-- Down Migration

alter table posts drop column closes_at;