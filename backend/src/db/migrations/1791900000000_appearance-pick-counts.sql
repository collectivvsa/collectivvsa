-- Adds a running count of how often each avatar and emblem is picked. One row per avatar or emblem,
-- holding only a number: no member, no group and no time.
-- Up Migration

-- The counts outlast a group's closing, since no row says which group a pick came from.
create table appearance_picks (
  kind text not null,
  key text not null,
  picks bigint not null default 0,
  primary key (kind, key)
);

-- The web server may read the counts and add to them. The operator console may only read them.
grant select, insert, update (picks) on appearance_picks to cva_api;

grant select on appearance_picks to cva_admin;

-- Down Migration
drop table appearance_picks;
