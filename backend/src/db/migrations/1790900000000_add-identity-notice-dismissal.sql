-- Up Migration

alter table participants
  add column identity_notice_dismissed_at timestamptz;

grant select (identity_notice_dismissed_at) on participants to cva_api;
grant insert (identity_notice_dismissed_at) on participants to cva_api;
grant update (identity_notice_dismissed_at) on participants to cva_api;

-- Down Migration

revoke select (identity_notice_dismissed_at) on participants from cva_api;
revoke insert (identity_notice_dismissed_at) on participants from cva_api;
revoke update (identity_notice_dismissed_at) on participants from cva_api;

alter table participants
  drop column identity_notice_dismissed_at;
