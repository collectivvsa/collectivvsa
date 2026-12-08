-- Adds the ad counters of the support page: one row per day and event with a count, and one row per day of
-- revenue entered by an operator. Neither is linked to a group or member.
-- Up Migration

create table ads_events_daily (
  day         date not null,
  event       text not null,
  event_count bigint not null default 0,
  primary key (day, event)
);

create table ads_revenue_daily (
  day           date primary key,
  revenue_cents bigint not null default 0,
  impressions   bigint,
  note          text,
  updated_by    uuid references admin_accounts(id) on delete set null,
  updated_at    timestamptz not null default now()
);

-- The web server and the operator console may read, add and change both tables.
grant select, insert, update on ads_events_daily to cva_api;
grant select, insert, update on ads_events_daily to cva_admin;
grant select, insert, update on ads_revenue_daily to cva_api;
grant select, insert, update on ads_revenue_daily to cva_admin;

-- Down Migration

revoke all privileges on ads_events_daily from cva_api;
revoke all privileges on ads_events_daily from cva_admin;
revoke all privileges on ads_revenue_daily from cva_api;
revoke all privileges on ads_revenue_daily from cva_admin;
drop table if exists ads_revenue_daily;
drop table if exists ads_events_daily;
