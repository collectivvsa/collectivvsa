-- Takes away the closing process's right to delete posts directly, so a withheld post can be deleted only
-- through the function that skips frozen and legally held groups.
-- Up Migration

revoke delete on posts from cva_close_worker;

-- Down Migration

grant delete on posts to cva_close_worker;
