-- Adds requests for a newer room key. An organizer's app asks with a proof that it holds an earlier room
-- key, an HMAC the server cannot make since it holds no room key.
-- Up Migration

-- One request per organizer or co-organizer, under the public key on their record, with the epoch its
-- proof is made under.
create table room_key_requests (
  initiative_id text not null references initiatives(id) on delete cascade,
  participant_id uuid not null references participants(id) on delete cascade,
  public_key text not null,
  proof_epoch integer not null,
  proof text not null check (proof ~ '^[A-Za-z0-9_-]{43}$'),
  created_at timestamptz not null default now(),
  primary key (initiative_id, participant_id),
  foreign key (initiative_id, proof_epoch) references room_key_epochs (initiative_id, epoch) on delete cascade
);

-- Only the web server may read and write requests.
grant select, insert, update, delete on room_key_requests to cva_api;

-- When a member's public key changes, deletes room key copies and requests made for any other key.
create or replace function cva_room_keys_follow_public_key() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  delete from public.room_key_grants where participant_id = new.id and public_key is distinct from new.public_key;
  delete from public.room_key_hand_overs where to_participant_id = new.id and to_public_key is distinct from new.public_key;
  delete from public.room_key_requests where participant_id = new.id and public_key is distinct from new.public_key;
  return null;
end;
$$;

-- When someone stops being the organizer or an accepted co-organizer, deletes their room key copies,
-- copies left for them and their request, and makes the next room key due at once.
create or replace function cva_room_keys_follow_standing() returns trigger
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
    delete from public.room_key_requests where participant_id = new.id;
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

-- Down Migration

create or replace function cva_room_keys_follow_standing() returns trigger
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

create or replace function cva_room_keys_follow_public_key() returns trigger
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

drop table if exists room_key_requests;
