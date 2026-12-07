-- Up Migration

create table unclaimed_deks (
  dek_ref    text primary key,
  created_at timestamptz not null default now()
);

comment on table unclaimed_deks is
  'DEK refs allocated for an initiative creation that may not have committed; the close worker destroys any that stay unreferenced.';

grant insert, delete on unclaimed_deks to cva_api;
grant select (dek_ref) on unclaimed_deks to cva_api;
grant select, delete on unclaimed_deks to cva_close_worker;

-- Down Migration

revoke insert, delete on unclaimed_deks from cva_api;
revoke select (dek_ref) on unclaimed_deks from cva_api;
revoke select, delete on unclaimed_deks from cva_close_worker;
drop table unclaimed_deks;
