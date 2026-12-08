-- Lets the closing process read and delete the daily ad counters, so old rows can be deleted.
-- Up Migration

grant select, delete on ads_events_daily to cva_close_worker;

-- Down Migration

revoke select, delete on ads_events_daily from cva_close_worker;
