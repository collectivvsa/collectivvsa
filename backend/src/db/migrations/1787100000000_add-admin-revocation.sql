-- Adds revoked_at to operator accounts, which withdraws an operator's access while keeping the account, so
-- its access-log rows still name it.
-- Up Migration

alter table admin_accounts add column revoked_at timestamptz;

comment on column admin_accounts.revoked_at is
  'Operator offboarding (audit L-7). Non-null = access withdrawn: refused at login AND at refresh rotation, '
  'which also revokes the account''s live token family. Preferred over deleting the row, because a delete '
  'nulls admin_access_log.admin_id and erases who did what. Reversible (set back to null) for a suspension.';

-- Down Migration

alter table admin_accounts drop column revoked_at;
