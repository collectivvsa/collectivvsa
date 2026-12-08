-- End-to-end encryption, the organizers' room key: a key of its own for the organizers' room, held only by
-- the organizer and co-organizers. It is made in an organizer's app, and the server holds it only sealed.
-- Up Migration

-- One row per epoch of the room key, never the key itself: who made it, and from when the next one is due.
create table room_key_epochs (
  initiative_id text not null references initiatives(id) on delete cascade,
  epoch integer not null check (epoch >= 1),
  created_by_participant_id uuid references participants(id) on delete set null,
  created_at timestamptz not null default now(),
  renew_due_at timestamptz,
  primary key (initiative_id, epoch)
);

-- An organizer's own copy of the room key, sealed so only their private key opens it, one per person per
-- epoch, with the public key it is under.
create table room_key_grants (
  initiative_id text not null,
  epoch integer not null,
  participant_id uuid not null references participants(id) on delete cascade,
  public_key text not null,
  sealed_key text not null check (sealed_key ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  granted_at timestamptz not null default now(),
  primary key (initiative_id, epoch, participant_id),
  foreign key (initiative_id, epoch) references room_key_epochs (initiative_id, epoch) on delete cascade
);
create index room_key_grants_participant_idx on room_key_grants (participant_id);

-- A copy one organizer's app left for another member after the two compared words worked out from the
-- receiver's public key. Sealed to that key and tagged under a key from the group key, which the server
-- does not hold.
create table room_key_hand_overs (
  initiative_id text not null,
  epoch integer not null,
  to_participant_id uuid not null references participants(id) on delete cascade,
  to_public_key text not null,
  from_participant_id uuid references participants(id) on delete set null,
  sealed_key text not null check (sealed_key ~ '^v2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$'),
  created_at timestamptz not null default now(),
  primary key (initiative_id, epoch, to_participant_id),
  foreign key (initiative_id, epoch) references room_key_epochs (initiative_id, epoch) on delete cascade
);
create index room_key_hand_overs_to_idx on room_key_hand_overs (to_participant_id);
create index room_key_hand_overs_from_idx on room_key_hand_overs (from_participant_id);

-- Only the web server may read and write these tables. The operator console and the other processes get no
-- access.
grant select, insert, update, delete on room_key_epochs to cva_api;
grant select, insert, update, delete on room_key_grants to cva_api;
grant select, insert, update, delete on room_key_hand_overs to cva_api;

-- When a member's public key changes, deletes room key copies sealed to any other key.
create function cva_room_keys_follow_public_key() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  delete from public.room_key_grants where participant_id = new.id and public_key is distinct from new.public_key;
  delete from public.room_key_hand_overs where to_participant_id = new.id and to_public_key is distinct from new.public_key;
  return null;
end;
$$;

create trigger room_keys_follow_public_key
  after update of public_key on participants
  for each row when (old.public_key is distinct from new.public_key)
  execute function cva_room_keys_follow_public_key();

-- When someone stops being the organizer or an accepted co-organizer, deletes their room key copies and
-- any left for them, and makes the next room key due at once. A declined or withdrawn invitee loses the
-- copy left for them.
create function cva_room_keys_follow_standing() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  was_lead boolean := old.is_organizer or old.co_organizer_state = 'accepted';
  is_lead boolean := new.is_organizer or new.co_organizer_state = 'accepted';
begin
  if was_lead and not is_lead then
    delete from public.room_key_grants where participant_id = new.id;
    delete from public.room_key_hand_overs where to_participant_id = new.id;
    update public.room_key_epochs e
       set renew_due_at = least(coalesce(e.renew_due_at, 'infinity'::timestamptz), now())
     where e.initiative_id = new.initiative_id
       and e.epoch = (select max(m.epoch) from public.room_key_epochs m where m.initiative_id = new.initiative_id);
  elsif not is_lead and new.co_organizer_state <> 'pending' then
    delete from public.room_key_hand_overs where to_participant_id = new.id;
  end if;
  return null;
end;
$$;

create trigger room_keys_follow_standing
  after update of is_organizer, co_organizer_state on participants
  for each row when ((old.is_organizer, old.co_organizer_state) is distinct from (new.is_organizer, new.co_organizer_state))
  execute function cva_room_keys_follow_standing();

-- When an organizer's or co-organizer's record is deleted, their copies go with it and the next room key
-- is due at once.
create function cva_room_key_renewal_after_leave() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.room_key_epochs e
     set renew_due_at = least(coalesce(e.renew_due_at, 'infinity'::timestamptz), now())
    from (select distinct initiative_id from gone where is_organizer or co_organizer_state = 'accepted') g
   where e.initiative_id = g.initiative_id
     and e.epoch = (select max(m.epoch) from public.room_key_epochs m where m.initiative_id = g.initiative_id);
  return null;
end;
$$;

create trigger room_key_renewal_after_leave
  after delete on participants
  referencing old table as gone
  for each statement
  execute function cva_room_key_renewal_after_leave();

-- Down Migration

drop trigger if exists room_key_renewal_after_leave on participants;
drop function if exists cva_room_key_renewal_after_leave();
drop trigger if exists room_keys_follow_standing on participants;
drop function if exists cva_room_keys_follow_standing();
drop trigger if exists room_keys_follow_public_key on participants;
drop function if exists cva_room_keys_follow_public_key();
drop table if exists room_key_hand_overs;
drop table if exists room_key_grants;
drop table if exists room_key_epochs;
