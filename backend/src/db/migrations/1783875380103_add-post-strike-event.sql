-- Up Migration

alter table posts add column strike_event text
  check (strike_event in ('cancelled', 'completed'));

-- Down Migration

alter table posts drop column strike_event;
