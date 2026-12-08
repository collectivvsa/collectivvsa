-- Adds the organizing team's requests for the Verified chat's key. An organizer's app asks with a proof
-- made under the room key over its own public key, and a holder's app hands the key only to a proof that
-- checks.
-- Up Migration

-- One request per organizer or co-organizer, under the public key on their record, with the room key epoch
-- its proof is made under.
create table verified_key_lead_requests (
  initiative_id text not null references initiatives(id) on delete cascade,
  participant_id uuid not null references participants(id) on delete cascade,
  public_key text not null,
  room_epoch integer not null check (room_epoch >= 1),
  proof text not null check (proof ~ '^[A-Za-z0-9_-]{43}$'),
  created_at timestamptz not null default now(),
  primary key (initiative_id, participant_id)
);

-- Only the web server may read and write requests.
grant select, insert, update, delete on verified_key_lead_requests to cva_api;

-- Deletes a request when its maker's public key changes or they stop being the organizer or an accepted
-- co-organizer.
create function cva_verified_key_lead_requests_follow() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  delete from public.verified_key_lead_requests
   where participant_id = new.id
     and (public_key is distinct from new.public_key or not (new.is_organizer or new.co_organizer_state = 'accepted'));
  return null;
end;
$$;

create trigger verified_key_lead_requests_follow
  after update of public_key, is_organizer, co_organizer_state on participants
  for each row when ((old.public_key, old.is_organizer, old.co_organizer_state) is distinct from (new.public_key, new.is_organizer, new.co_organizer_state))
  execute function cva_verified_key_lead_requests_follow();

-- Down Migration

drop trigger if exists verified_key_lead_requests_follow on participants;
drop function if exists cva_verified_key_lead_requests_follow();
drop table if exists verified_key_lead_requests;
