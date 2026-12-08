-- Extends the legal-hold guard to pledges, push subscriptions, post attachments, agreements and bookmarks,
-- and support messages and notes.
-- Up Migration

-- Pledges get the shared guard for the web server.
create trigger cva_hold_guard before update or delete on authorization_pledges for each row execute function cva_reject_write_under_legal_hold();

-- Under a legal hold, neither the web server nor the notification sender may change or delete a push
-- subscription.
create or replace function cva_reject_push_write_under_legal_hold() returns trigger as $$
declare
  is_held boolean;
begin
  if current_user not in ('cva_api', 'cva_notification_worker') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  select legal_hold into is_held from initiatives
    where id = case when tg_op = 'DELETE' then old.initiative_id else new.initiative_id end;
  if coalesce(is_held, false) then
    raise exception '% may not % push_subscriptions under a legal hold — preserved contact evidence is immutable (audit round 26)', current_user, tg_op;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$ language plpgsql;
create trigger cva_hold_guard before update or delete on push_subscriptions for each row execute function cva_reject_push_write_under_legal_hold();

-- Under a legal hold, the web server may not change or delete a post's images, files, agreements or
-- bookmarks.
create or replace function cva_reject_post_child_write_under_legal_hold() returns trigger as $$
declare
  is_held boolean;
begin
  if current_user <> 'cva_api' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  select i.legal_hold into is_held
    from posts p join initiatives i on i.id = p.initiative_id
    where p.id = case when tg_op = 'DELETE' then old.post_id else new.post_id end;
  if coalesce(is_held, false) then
    raise exception 'cva_api may not % % under a legal hold — preserved evidence is immutable (audit round 26)', tg_op, tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$ language plpgsql;
create trigger cva_hold_guard before update or delete on post_images    for each row execute function cva_reject_post_child_write_under_legal_hold();
create trigger cva_hold_guard before update or delete on post_files     for each row execute function cva_reject_post_child_write_under_legal_hold();
create trigger cva_hold_guard before update or delete on post_agreements for each row execute function cva_reject_post_child_write_under_legal_hold();
create trigger cva_hold_guard before update or delete on post_bookmarks for each row execute function cva_reject_post_child_write_under_legal_hold();

-- Under a legal hold, neither the web server nor the operator console may change or delete support
-- messages or notes.
create or replace function cva_reject_support_child_write_under_legal_hold() returns trigger as $$
declare
  is_held boolean;
begin
  if current_user not in ('cva_api', 'cva_admin') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  select i.legal_hold into is_held
    from support_conversations sc join initiatives i on i.id = sc.initiative_id
    where sc.handle = case when tg_op = 'DELETE' then old.handle else new.handle end;
  if coalesce(is_held, false) then
    raise exception '% may not % % under a legal hold — preserved evidence is immutable (audit round 26)', current_user, tg_op, tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$ language plpgsql;
create trigger cva_hold_guard before update or delete on support_messages for each row execute function cva_reject_support_child_write_under_legal_hold();
create trigger cva_hold_guard before update or delete on support_notes    for each row execute function cva_reject_support_child_write_under_legal_hold();

-- Down Migration

drop trigger if exists cva_hold_guard on authorization_pledges;
drop trigger if exists cva_hold_guard on push_subscriptions;
drop trigger if exists cva_hold_guard on post_images;
drop trigger if exists cva_hold_guard on post_files;
drop trigger if exists cva_hold_guard on post_agreements;
drop trigger if exists cva_hold_guard on post_bookmarks;
drop trigger if exists cva_hold_guard on support_messages;
drop trigger if exists cva_hold_guard on support_notes;
drop function if exists cva_reject_push_write_under_legal_hold();
drop function if exists cva_reject_post_child_write_under_legal_hold();
drop function if exists cva_reject_support_child_write_under_legal_hold();
