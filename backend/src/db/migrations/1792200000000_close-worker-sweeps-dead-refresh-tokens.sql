-- Lets the closing process delete refresh-token rows, which it uses to clear sign-in sessions that can
-- never be used again. It may read each row's id, owner and timestamps, never the token hash, and cannot
-- add or change a row.
-- Up Migration

grant select (id, subject_type, subject_id, created_at, expires_at, revoked_at) on refresh_tokens to cva_close_worker;
grant delete on refresh_tokens to cva_close_worker;

-- Down Migration

revoke delete on refresh_tokens from cva_close_worker;
revoke select (id, subject_type, subject_id, created_at, expires_at, revoked_at) on refresh_tokens from cva_close_worker;
