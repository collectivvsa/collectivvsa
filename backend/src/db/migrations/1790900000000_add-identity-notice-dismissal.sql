-- Adds when a member last dismissed the chat notice that usernames are not verified, so a dismissal is
-- kept across sign-ins. A plain timestamp, empty until the member dismisses the notice.
-- Up Migration

alter table participants
  add column identity_notice_dismissed_at timestamptz;

-- Only the web server may read, add or change it. The operator console and the notification sender cannot.
grant select (identity_notice_dismissed_at) on participants to cva_api;
grant insert (identity_notice_dismissed_at) on participants to cva_api;
grant update (identity_notice_dismissed_at) on participants to cva_api;

-- Down Migration

revoke select (identity_notice_dismissed_at) on participants from cva_api;
revoke insert (identity_notice_dismissed_at) on participants from cva_api;
revoke update (identity_notice_dismissed_at) on participants from cva_api;

alter table participants
  drop column identity_notice_dismissed_at;
