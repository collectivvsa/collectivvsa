-- Adds a registry of which group owns each key reference, so no key reference can belong to two groups,
-- and extends the legal-hold guards to adding rows and to the email blocklist.
-- Up Migration

-- One row per key reference, naming the group that owns it. Its primary key lets a reference belong to one
-- group only.
create table initiative_dek_refs (
  dek_ref       text primary key,
  initiative_id text not null references initiatives(id) on delete cascade
);
insert into initiative_dek_refs (dek_ref, initiative_id)
  select dek_ref, id from (
    select id, content_dek_ref as dek_ref from initiatives
    union
    select id, contact_dek_ref from initiatives
  ) x;

drop trigger if exists cva_dek_ref_ownership on initiatives;
drop function if exists cva_enforce_dek_ref_ownership();
drop index if exists initiatives_content_dek_ref_idx;
drop index if exists initiatives_contact_dek_ref_idx;

-- Before a group is added, its two key references must differ and must not be registered already. It runs
-- with its owner's rights, since the web server has no access to the registry.
create or replace function cva_check_dek_ref_ownership() returns trigger
  language plpgsql
  security definer
  set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.content_dek_ref = new.contact_dek_ref then
    raise exception 'initiatives.content_dek_ref and contact_dek_ref must differ (audit round 27)';
  end if;
  if exists (select 1 from public.initiative_dek_refs where dek_ref in (new.content_dek_ref, new.contact_dek_ref)) then
    raise exception 'a DEK ref is already owned by another initiative — refusing cross-initiative DEK sharing (audit round 27/28)';
  end if;
  return new;
end;
$$;
create trigger cva_check_dek_ref_ownership before insert on initiatives for each row execute function cva_check_dek_ref_ownership();

-- After a group is added, registers its two key references. A reference already taken makes the insert
-- fail.
create or replace function cva_register_dek_refs() returns trigger
  language plpgsql
  security definer
  set search_path = pg_catalog, public, pg_temp
as $$
begin
  begin
    insert into public.initiative_dek_refs (dek_ref, initiative_id)
      values (new.content_dek_ref, new.id), (new.contact_dek_ref, new.id);
  exception when unique_violation then
    raise exception 'a DEK ref is already owned by another initiative — refusing cross-initiative DEK sharing (audit round 27/28)';
  end;
  return new;
end;
$$;
create trigger cva_register_dek_refs after insert on initiatives for each row execute function cva_register_dek_refs();

-- Support messages and notes: the web server may not add, change or delete them under a legal hold. The
-- operator console may add replies, but not change or delete them.
create or replace function cva_reject_support_child_write_under_legal_hold() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
begin
  if not (current_user = 'cva_api' or (tg_op <> 'INSERT' and current_user = 'cva_admin')) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.handle is distinct from old.handle then
    raise exception '% may not re-parent %.handle (audit round 27)', current_user, tg_table_name;
  end if;
  select sc.initiative_id into iid from public.support_conversations sc
    where sc.handle = case when tg_op = 'DELETE' then old.handle else new.handle end;
  if iid is null then return case when tg_op = 'DELETE' then old else new end; end if;
  if cva_read_hold_serialized(iid, current_user) then
    raise exception '% may not % % under a legal hold — preserved evidence is immutable (audit round 26/27/28)', current_user, tg_op, tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Every legal-hold guard also covers adding rows, and the email blocklist gets the same guard.
drop trigger if exists cva_hold_guard on posts;
create trigger cva_hold_guard before insert or update or delete on posts for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on participants;
create trigger cva_hold_guard before insert or update or delete on participants for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on documents;
create trigger cva_hold_guard before insert or update or delete on documents for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on document_suggestions;
create trigger cva_hold_guard before insert or update or delete on document_suggestions for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on reports;
create trigger cva_hold_guard before insert or update or delete on reports for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on support_conversations;
create trigger cva_hold_guard before insert or update or delete on support_conversations for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on strike_commitments;
create trigger cva_hold_guard before insert or update or delete on strike_commitments for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on meeting_commitments;
create trigger cva_hold_guard before insert or update or delete on meeting_commitments for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on organizer_contacts;
create trigger cva_hold_guard before insert or update or delete on organizer_contacts for each row execute function cva_reject_write_under_legal_hold();
drop trigger if exists cva_hold_guard on authorization_pledges;
create trigger cva_hold_guard before insert or update or delete on authorization_pledges for each row execute function cva_reject_write_under_legal_hold();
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

drop trigger if exists cva_hold_guard on support_messages;
create trigger cva_hold_guard before insert or update or delete on support_messages for each row execute function cva_reject_support_child_write_under_legal_hold();
drop trigger if exists cva_hold_guard on support_notes;
create trigger cva_hold_guard before insert or update or delete on support_notes for each row execute function cva_reject_support_child_write_under_legal_hold();

-- Down Migration

drop trigger if exists cva_hold_guard on initiative_email_blocklist;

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

drop trigger if exists cva_register_dek_refs on initiatives;
drop trigger if exists cva_check_dek_ref_ownership on initiatives;
drop function if exists cva_register_dek_refs();
drop function if exists cva_check_dek_ref_ownership();
drop table if exists initiative_dek_refs;
create index if not exists initiatives_content_dek_ref_idx on initiatives (content_dek_ref);
create index if not exists initiatives_contact_dek_ref_idx on initiatives (contact_dek_ref);
create or replace function cva_enforce_dek_ref_ownership() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.content_dek_ref = new.contact_dek_ref then
    raise exception 'initiatives.content_dek_ref and contact_dek_ref must differ (audit round 27)';
  end if;
  if exists (
    select 1 from public.initiatives i
    where i.id <> new.id
      and (i.content_dek_ref in (new.content_dek_ref, new.contact_dek_ref)
        or i.contact_dek_ref in (new.content_dek_ref, new.contact_dek_ref))
  ) then
    raise exception 'a DEK ref is already owned by another initiative — refusing cross-initiative DEK sharing (audit round 27)';
  end if;
  return new;
end;
$$;
create trigger cva_dek_ref_ownership before insert on initiatives for each row execute function cva_enforce_dek_ref_ownership();
