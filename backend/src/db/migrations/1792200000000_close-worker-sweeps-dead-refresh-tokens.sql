-- Up Migration

grant select (id, subject_type, subject_id, created_at, expires_at, revoked_at) on refresh_tokens to cva_close_worker;
grant delete on refresh_tokens to cva_close_worker;

-- Down Migration

revoke delete on refresh_tokens from cva_close_worker;
revoke select (id, subject_type, subject_id, created_at, expires_at, revoked_at) on refresh_tokens from cva_close_worker;
