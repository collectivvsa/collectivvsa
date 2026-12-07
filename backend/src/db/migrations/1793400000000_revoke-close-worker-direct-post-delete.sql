-- Up Migration

revoke delete on posts from cva_close_worker;

-- Down Migration

grant delete on posts to cva_close_worker;
