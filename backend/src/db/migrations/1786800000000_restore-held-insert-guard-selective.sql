-- Guards adding rows too while a group is under a legal hold, on every guarded table except reports,
-- support threads and support messages, which members and the operator may still add to. Lets the
-- notification sender read a group's status.
-- Up Migration

-- The notification sender may read a group's status, to stop sending once the group is closing.
grant select (status) on initiatives to cva_notification_worker;

-- Under a legal hold, the web server may not add, change or delete rows in these tables.
drop trigger if exists cva_hold_guard on posts;
create trigger cva_hold_guard before insert or update or delete on posts for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on participants;
create trigger cva_hold_guard before insert or update or delete on participants for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on documents;
create trigger cva_hold_guard before insert or update or delete on documents for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on document_suggestions;
create trigger cva_hold_guard before insert or update or delete on document_suggestions for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on strike_commitments;
create trigger cva_hold_guard before insert or update or delete on strike_commitments for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on meeting_commitments;
create trigger cva_hold_guard before insert or update or delete on meeting_commitments for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on organizer_contacts;
create trigger cva_hold_guard before insert or update or delete on organizer_contacts for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on authorization_pledges;
create trigger cva_hold_guard before insert or update or delete on authorization_pledges for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on initiative_email_blocklist;
create trigger cva_hold_guard before insert or update or delete on initiative_email_blocklist for each row execute function cva_reject_write_under_legal_hold();

drop trigger if exists cva_hold_guard on poll_responses;
create trigger cva_hold_guard before insert or update or delete on poll_responses for each row execute function cva_reject_poll_response_write_under_legal_hold();

drop trigger if exists cva_hold_guard on push_subscriptions;
create trigger cva_hold_guard before insert or update or delete on push_subscriptions for each row execute function cva_reject_push_write_under_legal_hold();

drop trigger if exists cva_hold_guard on post_images;
create trigger cva_hold_guard before insert or update or delete on post_images for each row execute function cva_reject_post_child_write_under_legal_hold();
drop trigger if exists cva_hold_guard on post_files;
create trigger cva_hold_guard before insert or update or delete on post_files for each row execute function cva_reject_post_child_write_under_legal_hold();
drop trigger if exists cva_hold_guard on post_agreements;
create trigger cva_hold_guard before insert or update or delete on post_agreements for each row execute function cva_reject_post_child_write_under_legal_hold();
drop trigger if exists cva_hold_guard on post_bookmarks;
create trigger cva_hold_guard before insert or update or delete on post_bookmarks for each row execute function cva_reject_post_child_write_under_legal_hold();

drop trigger if exists cva_hold_guard on support_notes;
create trigger cva_hold_guard before insert or update or delete on support_notes for each row execute function cva_reject_support_child_write_under_legal_hold();

-- Reports, support threads and support messages may be added to under a hold, but not changed or deleted.
drop trigger if exists cva_hold_guard on reports;
create trigger cva_hold_guard before update or delete on reports for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on support_conversations;
create trigger cva_hold_guard before update or delete on support_conversations for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on support_messages;
create trigger cva_hold_guard before update or delete on support_messages for each row execute function cva_reject_support_child_write_under_legal_hold();

-- Down Migration

do $$
begin
  raise exception 'Migration 1786800000000 is irreversible (audit round 30): rolling back would reopen held-initiative evidence fabrication. Write a new forward migration instead.';
end
$$;
