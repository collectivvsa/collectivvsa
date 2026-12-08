-- Adds a flag on a member whose co-organizer role was taken away, so they can be told. It can be set only
-- while the member holds no co-organizer state.
-- Up Migration

alter table participants add column co_organizer_revoked_unseen boolean not null default false;

alter table participants add constraint participants_revoke_notice_needs_no_role
  check (not co_organizer_revoked_unseen or co_organizer_state = 'none');

-- Grants the web server read access to the flag.
grant select (co_organizer_revoked_unseen) on participants to cva_api;

-- Down Migration

revoke select (co_organizer_revoked_unseen) on participants from cva_api;
alter table participants drop constraint participants_revoke_notice_needs_no_role;
alter table participants drop column co_organizer_revoked_unseen;
