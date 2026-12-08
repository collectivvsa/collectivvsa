-- Adds the cleanup list for group keys created before their group is saved: one row per key reference. The
-- closing process destroys any key that no group claims.
-- Up Migration

create table unclaimed_deks (
  dek_ref    text primary key,
  created_at timestamptz not null default now()
);

comment on table unclaimed_deks is
  'DEK refs allocated for an initiative creation that may not have committed; the close worker destroys any that stay unreferenced.';

-- The web server may add and delete entries and read only the key reference. The closing process may read
-- and delete entries.
grant insert, delete on unclaimed_deks to cva_api;
grant select (dek_ref) on unclaimed_deks to cva_api;
grant select, delete on unclaimed_deks to cva_close_worker;

-- Down Migration

revoke insert, delete on unclaimed_deks from cva_api;
revoke select (dek_ref) on unclaimed_deks from cva_api;
revoke select, delete on unclaimed_deks from cva_close_worker;
drop table unclaimed_deks;
