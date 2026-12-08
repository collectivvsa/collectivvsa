-- Adds database guards on the web server: it may not change a group that is being closed, and may not
-- change or delete the data of a group under a legal hold.
-- Up Migration

-- The web server may not change a group row in the closing state, its legal hold or key references, or set
-- it to closing.
create or replace function cva_guard_initiatives_api_immutable() returns trigger as $$
begin
  if current_user = 'cva_api' then
    if old.status = 'closing' then
      raise exception 'cva_api may not modify an initiative already in the closing shred state (audit round 25)';
    end if;
    if new.legal_hold is distinct from old.legal_hold then
      raise exception 'cva_api may not modify initiatives.legal_hold — legal holds are set only by the two-approver compliance path (audit round 24)';
    end if;
    if new.content_dek_ref is distinct from old.content_dek_ref then
      raise exception 'cva_api may not modify initiatives.content_dek_ref — DEK refs are immutable after creation (audit round 24)';
    end if;
    if new.contact_dek_ref is distinct from old.contact_dek_ref then
      raise exception 'cva_api may not modify initiatives.contact_dek_ref — DEK refs are immutable after creation (audit round 24)';
    end if;
    if new.status = 'closing' and old.status is distinct from 'closing' then
      raise exception 'cva_api may not set initiatives.status = closing — only the close worker enters the crypto-shred state (audit round 24)';
    end if;
  end if;
  return new;
end;
$$ language plpgsql;

-- Rejects the web server's updates and deletes on a row whose group is under a legal hold. Other roles
-- pass through.
create or replace function cva_reject_write_under_legal_hold() returns trigger as $$
declare
  iid text;
  is_held boolean;
begin
  if current_user <> 'cva_api' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  iid := case when tg_op = 'DELETE' then old.initiative_id else new.initiative_id end;
  select legal_hold into is_held from initiatives where id = iid;
  if coalesce(is_held, false) then
    raise exception 'cva_api may not % %.% under a legal hold — preserved evidence is immutable (audit round 25)', tg_op, tg_table_name, iid;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$ language plpgsql;

-- Attached to posts, members, documents, suggestions, reports, support threads, commitments and the
-- organizer's contact. Adding rows stays allowed.
create trigger cva_hold_guard before update or delete on posts                for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before update or delete on participants         for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before update or delete on documents            for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before update or delete on document_suggestions for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before update or delete on reports              for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before update or delete on support_conversations for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before update or delete on strike_commitments   for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before update or delete on meeting_commitments  for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before update or delete on organizer_contacts   for each row execute function cva_reject_write_under_legal_hold();

-- Poll answers get the same guard, finding their group through the poll.
create or replace function cva_reject_poll_response_write_under_legal_hold() returns trigger as $$
declare
  is_held boolean;
begin
  if current_user <> 'cva_api' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  select i.legal_hold into is_held
    from posts p join initiatives i on i.id = p.initiative_id
    where p.id = case when tg_op = 'DELETE' then old.poll_id else new.poll_id end;
  if coalesce(is_held, false) then
    raise exception 'cva_api may not % poll_responses under a legal hold — preserved evidence is immutable (audit round 25)', tg_op;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$ language plpgsql;
create trigger cva_hold_guard before update or delete on poll_responses for each row execute function cva_reject_poll_response_write_under_legal_hold();

-- Down Migration

drop trigger if exists cva_hold_guard on posts;
drop trigger if exists cva_hold_guard on participants;
drop trigger if exists cva_hold_guard on documents;
drop trigger if exists cva_hold_guard on document_suggestions;
drop trigger if exists cva_hold_guard on reports;
drop trigger if exists cva_hold_guard on support_conversations;
drop trigger if exists cva_hold_guard on poll_responses;
drop trigger if exists cva_hold_guard on strike_commitments;
drop trigger if exists cva_hold_guard on meeting_commitments;
drop trigger if exists cva_hold_guard on organizer_contacts;
drop function if exists cva_reject_write_under_legal_hold();
drop function if exists cva_reject_poll_response_write_under_legal_hold();

create or replace function cva_guard_initiatives_api_immutable() returns trigger as $$
begin
  if current_user = 'cva_api' then
    if new.legal_hold is distinct from old.legal_hold then
      raise exception 'cva_api may not modify initiatives.legal_hold — legal holds are set only by the two-approver compliance path (audit round 24)';
    end if;
    if new.content_dek_ref is distinct from old.content_dek_ref then
      raise exception 'cva_api may not modify initiatives.content_dek_ref — DEK refs are immutable after creation (audit round 24)';
    end if;
    if new.contact_dek_ref is distinct from old.contact_dek_ref then
      raise exception 'cva_api may not modify initiatives.contact_dek_ref — DEK refs are immutable after creation (audit round 24)';
    end if;
    if new.status = 'closing' and old.status is distinct from 'closing' then
      raise exception 'cva_api may not set initiatives.status = closing — only the close worker enters the crypto-shred state (audit round 24)';
    end if;
  end if;
  return new;
end;
$$ language plpgsql;
