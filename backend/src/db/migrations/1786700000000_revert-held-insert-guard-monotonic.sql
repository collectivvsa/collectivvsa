-- Sets every legal-hold guard to reject only changes and deletions, so rows can be added while a group is
-- held. The key-reference registry stays in place.
-- Up Migration

drop trigger if exists cva_hold_guard on posts;
create trigger cva_hold_guard before update or delete on posts for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on participants;
create trigger cva_hold_guard before update or delete on participants for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on documents;
create trigger cva_hold_guard before update or delete on documents for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on document_suggestions;
create trigger cva_hold_guard before update or delete on document_suggestions for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on reports;
create trigger cva_hold_guard before update or delete on reports for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on support_conversations;
create trigger cva_hold_guard before update or delete on support_conversations for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on strike_commitments;
create trigger cva_hold_guard before update or delete on strike_commitments for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on meeting_commitments;
create trigger cva_hold_guard before update or delete on meeting_commitments for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on organizer_contacts;
create trigger cva_hold_guard before update or delete on organizer_contacts for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on authorization_pledges;
create trigger cva_hold_guard before update or delete on authorization_pledges for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on initiative_email_blocklist;
create trigger cva_hold_guard before update or delete on initiative_email_blocklist for each row execute function cva_reject_write_under_legal_hold();

drop trigger if exists cva_hold_guard on poll_responses;
create trigger cva_hold_guard before update or delete on poll_responses for each row execute function cva_reject_poll_response_write_under_legal_hold();

drop trigger if exists cva_hold_guard on push_subscriptions;
create trigger cva_hold_guard before update or delete on push_subscriptions for each row execute function cva_reject_push_write_under_legal_hold();

drop trigger if exists cva_hold_guard on post_images;
create trigger cva_hold_guard before update or delete on post_images for each row execute function cva_reject_post_child_write_under_legal_hold();
drop trigger if exists cva_hold_guard on post_files;
create trigger cva_hold_guard before update or delete on post_files for each row execute function cva_reject_post_child_write_under_legal_hold();
drop trigger if exists cva_hold_guard on post_agreements;
create trigger cva_hold_guard before update or delete on post_agreements for each row execute function cva_reject_post_child_write_under_legal_hold();
drop trigger if exists cva_hold_guard on post_bookmarks;
create trigger cva_hold_guard before update or delete on post_bookmarks for each row execute function cva_reject_post_child_write_under_legal_hold();

drop trigger if exists cva_hold_guard on support_messages;
create trigger cva_hold_guard before update or delete on support_messages for each row execute function cva_reject_support_child_write_under_legal_hold();
drop trigger if exists cva_hold_guard on support_notes;
create trigger cva_hold_guard before update or delete on support_notes for each row execute function cva_reject_support_child_write_under_legal_hold();

-- The support guard covers the web server and the operator console alike.
create or replace function cva_reject_support_child_write_under_legal_hold() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
begin
  if current_user not in ('cva_api', 'cva_admin') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.handle is distinct from old.handle then
    raise exception '% may not re-parent %.handle (audit round 27)', current_user, tg_table_name;
  end if;
  select sc.initiative_id into iid from public.support_conversations sc
    where sc.handle = case when tg_op = 'DELETE' then old.handle else new.handle end;
  if iid is null then return case when tg_op = 'DELETE' then old else new end; end if;
  if cva_read_hold_serialized(iid, current_user) then
    raise exception '% may not % % under a legal hold — preserved evidence is immutable (audit round 26/27)', current_user, tg_op, tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Down Migration

do $$
begin
  raise exception 'Migration 1786700000000 is irreversible (audit round 29): rolling back would reopen fixed legal-hold / cross-tenant-shred vulnerabilities. Write a new forward migration instead.';
end
$$;
