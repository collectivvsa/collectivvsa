-- Up Migration

grant select, delete on ads_events_daily to cva_close_worker;

-- Down Migration

revoke select, delete on ads_events_daily from cva_close_worker;
