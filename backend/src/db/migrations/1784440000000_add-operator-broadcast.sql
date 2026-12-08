-- Adds operator broadcasts: one row per message from the operator to every member, linked to no group or
-- member.
-- Up Migration

create table operator_broadcasts (
  id          uuid primary key default gen_random_uuid(),
  admin_id    uuid references admin_accounts(id) on delete set null,
  body        text not null,
  level       text not null default 'info' check (level in ('info', 'warning')),
  active      boolean not null default true,
  expires_at  timestamptz,
  created_at  timestamptz not null default now()
);

create index operator_broadcasts_active_created_idx
  on operator_broadcasts (active, created_at desc);

-- The operator console may write and read broadcasts.
grant select, insert, update on operator_broadcasts to cva_admin;

-- The web server may read broadcasts, to show them to members, and may also write them.
grant select, insert, update on operator_broadcasts to cva_api;

-- The notification sender may read broadcasts, to send them to members who chose to be notified.
grant select on operator_broadcasts to cva_notification_worker;

-- Down Migration

revoke all privileges on operator_broadcasts from cva_admin;
revoke all privileges on operator_broadcasts from cva_api;
revoke all privileges on operator_broadcasts from cva_notification_worker;
drop table if exists operator_broadcasts;
