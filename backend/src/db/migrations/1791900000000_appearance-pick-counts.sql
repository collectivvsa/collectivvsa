-- Up Migration

create table appearance_picks (
  kind text not null,
  key text not null,
  picks bigint not null default 0,
  primary key (kind, key)
);

grant select, insert, update (picks) on appearance_picks to cva_api;

grant select on appearance_picks to cva_admin;

-- Down Migration
drop table appearance_picks;
