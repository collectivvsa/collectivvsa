-- Marks posts the server writes itself, such as the announcement that a strike was scheduled.
-- Up Migration

alter table posts add column automated boolean not null default false;

-- Down Migration

alter table posts drop column automated;
