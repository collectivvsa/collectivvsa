-- Strengthens the legal-hold and key guards: a key reference belongs to one group only, a guarded row
-- cannot be moved to another group, and the hold check waits for a hold being placed at the same time.
-- Up Migration

-- A new group's content and contact key references must differ from each other and from every other
-- group's.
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

-- The web server's group guard, with the session's temporary tables searched last.
create or replace function cva_guard_initiatives_api_immutable() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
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
$$;

-- Reads whether a group is under a legal hold, waiting for any hold being placed on it at the same time.
-- It runs with its owner's rights, so the operator console needs no read access to holds.
create or replace function cva_read_hold_serialized(iid text, invoker text) returns boolean
  language plpgsql
  security definer
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  is_held boolean;
begin
  if invoker = 'cva_api' then
    select legal_hold into is_held from public.initiatives where id = iid for share;
  else
    perform pg_advisory_xact_lock(hashtext('legal_hold_vs_push_prune'), hashtext(iid));
    select legal_hold into is_held from public.initiatives where id = iid;
  end if;
  return coalesce(is_held, false);
end;
$$;

-- Tables with a direct group reference: the web server may not move a row to another group, nor change or
-- delete it while the group is under a legal hold.
create or replace function cva_reject_write_under_legal_hold() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
begin
  if current_user <> 'cva_api' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.initiative_id is distinct from old.initiative_id then
    raise exception 'cva_api may not re-parent %.initiative_id (audit round 27)', tg_table_name;
  end if;
  iid := case when tg_op = 'DELETE' then old.initiative_id else new.initiative_id end;
  if cva_read_hold_serialized(iid, current_user) then
    raise exception 'cva_api may not % % under a legal hold — preserved evidence is immutable (audit round 25/27)', tg_op, tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Poll answers, found through their poll, under the same rules.
create or replace function cva_reject_poll_response_write_under_legal_hold() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
begin
  if current_user <> 'cva_api' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.poll_id is distinct from old.poll_id then
    raise exception 'cva_api may not re-parent poll_responses.poll_id (audit round 27)';
  end if;
  select p.initiative_id into iid from public.posts p
    where p.id = case when tg_op = 'DELETE' then old.poll_id else new.poll_id end;
  if iid is null then return case when tg_op = 'DELETE' then old else new end; end if;
  if cva_read_hold_serialized(iid, current_user) then
    raise exception 'cva_api may not % poll_responses under a legal hold — preserved evidence is immutable (audit round 25/27)', tg_op;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Push subscriptions, under the same rules for the web server and the notification sender.
create or replace function cva_reject_push_write_under_legal_hold() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
begin
  if current_user not in ('cva_api', 'cva_notification_worker') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.initiative_id is distinct from old.initiative_id then
    raise exception '% may not re-parent push_subscriptions.initiative_id (audit round 27)', current_user;
  end if;
  iid := case when tg_op = 'DELETE' then old.initiative_id else new.initiative_id end;
  if cva_read_hold_serialized(iid, current_user) then
    raise exception '% may not % push_subscriptions under a legal hold — preserved contact evidence is immutable (audit round 26/27)', current_user, tg_op;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Post images, files, agreements and bookmarks, found through their post, under the same rules for the web
-- server.
create or replace function cva_reject_post_child_write_under_legal_hold() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
begin
  if current_user <> 'cva_api' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.post_id is distinct from old.post_id then
    raise exception 'cva_api may not re-parent %.post_id (audit round 27)', tg_table_name;
  end if;
  select p.initiative_id into iid from public.posts p
    where p.id = case when tg_op = 'DELETE' then old.post_id else new.post_id end;
  if iid is null then return case when tg_op = 'DELETE' then old else new end; end if;
  if cva_read_hold_serialized(iid, current_user) then
    raise exception 'cva_api may not % % under a legal hold — preserved evidence is immutable (audit round 26/27)', tg_op, tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Support messages and notes, found through their thread, under the same rules for the web server and the
-- operator console.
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

drop trigger if exists cva_dek_ref_ownership on initiatives;
drop function if exists cva_enforce_dek_ref_ownership();
drop index if exists initiatives_content_dek_ref_idx;
drop index if exists initiatives_contact_dek_ref_idx;

create or replace function cva_guard_initiatives_api_immutable() returns trigger as $$
begin
  if current_user = 'cva_api' then
    if old.status = 'closing' then raise exception 'cva_api may not modify an initiative already in the closing shred state (audit round 25)'; end if;
    if new.legal_hold is distinct from old.legal_hold then raise exception 'cva_api may not modify initiatives.legal_hold (audit round 24)'; end if;
    if new.content_dek_ref is distinct from old.content_dek_ref then raise exception 'cva_api may not modify initiatives.content_dek_ref (audit round 24)'; end if;
    if new.contact_dek_ref is distinct from old.contact_dek_ref then raise exception 'cva_api may not modify initiatives.contact_dek_ref (audit round 24)'; end if;
    if new.status = 'closing' and old.status is distinct from 'closing' then raise exception 'cva_api may not set initiatives.status = closing (audit round 24)'; end if;
  end if;
  return new;
end;
$$ language plpgsql;

create or replace function cva_reject_write_under_legal_hold() returns trigger as $$
declare iid text; is_held boolean;
begin
  if current_user <> 'cva_api' then return case when tg_op = 'DELETE' then old else new end; end if;
  iid := case when tg_op = 'DELETE' then old.initiative_id else new.initiative_id end;
  select legal_hold into is_held from initiatives where id = iid;
  if coalesce(is_held, false) then raise exception 'cva_api may not % % under a legal hold (audit round 25)', tg_op, tg_table_name; end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$ language plpgsql;

create or replace function cva_reject_poll_response_write_under_legal_hold() returns trigger as $$
declare is_held boolean;
begin
  if current_user <> 'cva_api' then return case when tg_op = 'DELETE' then old else new end; end if;
  select i.legal_hold into is_held from posts p join initiatives i on i.id = p.initiative_id
    where p.id = case when tg_op = 'DELETE' then old.poll_id else new.poll_id end;
  if coalesce(is_held, false) then raise exception 'cva_api may not % poll_responses under a legal hold (audit round 25)', tg_op; end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$ language plpgsql;

create or replace function cva_reject_push_write_under_legal_hold() returns trigger as $$
declare is_held boolean;
begin
  if current_user not in ('cva_api', 'cva_notification_worker') then return case when tg_op = 'DELETE' then old else new end; end if;
  select legal_hold into is_held from initiatives where id = case when tg_op = 'DELETE' then old.initiative_id else new.initiative_id end;
  if coalesce(is_held, false) then raise exception '% may not % push_subscriptions under a legal hold (audit round 26)', current_user, tg_op; end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$ language plpgsql;

create or replace function cva_reject_post_child_write_under_legal_hold() returns trigger as $$
declare is_held boolean;
begin
  if current_user <> 'cva_api' then return case when tg_op = 'DELETE' then old else new end; end if;
  select i.legal_hold into is_held from posts p join initiatives i on i.id = p.initiative_id
    where p.id = case when tg_op = 'DELETE' then old.post_id else new.post_id end;
  if coalesce(is_held, false) then raise exception 'cva_api may not % % under a legal hold (audit round 26)', tg_op, tg_table_name; end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$ language plpgsql;

create or replace function cva_reject_support_child_write_under_legal_hold() returns trigger as $$
declare is_held boolean;
begin
  if current_user not in ('cva_api', 'cva_admin') then return case when tg_op = 'DELETE' then old else new end; end if;
  select i.legal_hold into is_held from support_conversations sc join initiatives i on i.id = sc.initiative_id
    where sc.handle = case when tg_op = 'DELETE' then old.handle else new.handle end;
  if coalesce(is_held, false) then raise exception '% may not % % under a legal hold (audit round 26)', current_user, tg_op, tg_table_name; end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$ language plpgsql;

drop function if exists cva_read_hold_serialized(text, text);
