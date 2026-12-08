-- Adds a claim time to the key cleanup list: the closing process marks a key before destroying it, and
-- saving a group fails if its keys were already claimed.
-- Up Migration

alter table unclaimed_deks add column claimed_at timestamptz;

-- The closing process may set the claim time, and the web server may read it.
grant update (claimed_at) on unclaimed_deks to cva_close_worker;
grant select (claimed_at) on unclaimed_deks to cva_api;

-- Down Migration

revoke select (claimed_at) on unclaimed_deks from cva_api;
revoke update (claimed_at) on unclaimed_deks from cva_close_worker;
alter table unclaimed_deks drop column claimed_at;
