-- Up Migration

create table group_key_advance_requests (
  initiative_id text not null references initiatives(id) on delete cascade,
  participant_id uuid primary key references participants(id) on delete cascade,
  public_key text not null,
  proof text not null check (proof ~ '^[A-Za-z0-9_-]{43}$')
);
create index group_key_advance_requests_initiative_idx on group_key_advance_requests (initiative_id);

create table group_key_renewal_copies (
  initiative_id text not null,
  epoch integer not null,
  participant_id uuid not null references participants(id) on delete cascade,
  public_key text not null,
  sealed_key text not null check (sealed_key ~ '^v2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$'),
  primary key (initiative_id, epoch, participant_id),
  foreign key (initiative_id, epoch) references group_key_epochs (initiative_id, epoch) on delete cascade
);
create index group_key_renewal_copies_participant_idx on group_key_renewal_copies (participant_id);

create table room_key_advance_requests (
  initiative_id text not null references initiatives(id) on delete cascade,
  participant_id uuid primary key references participants(id) on delete cascade,
  public_key text not null,
  proof_epoch integer not null,
  proof text not null check (proof ~ '^[A-Za-z0-9_-]{43}$'),
  foreign key (initiative_id, proof_epoch) references room_key_epochs (initiative_id, epoch) on delete cascade
);
create index room_key_advance_requests_initiative_idx on room_key_advance_requests (initiative_id);

create table verified_key_lead_advance_requests (
  initiative_id text not null references initiatives(id) on delete cascade,
  participant_id uuid primary key references participants(id) on delete cascade,
  public_key text not null,
  room_epoch integer not null,
  proof text not null check (proof ~ '^[A-Za-z0-9_-]{43}$'),
  foreign key (initiative_id, room_epoch) references room_key_epochs (initiative_id, epoch) on delete cascade
);
create index verified_key_lead_advance_requests_initiative_idx on verified_key_lead_advance_requests (initiative_id);

grant select, insert, update, delete on group_key_advance_requests to cva_api;
grant select, insert, delete on group_key_renewal_copies to cva_api;
grant select, insert, update, delete on room_key_advance_requests to cva_api;
grant select, insert, update, delete on verified_key_lead_advance_requests to cva_api;

create function cva_advance_requests_follow_public_key() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  delete from public.group_key_advance_requests where participant_id = new.id and public_key is distinct from new.public_key;
  delete from public.group_key_renewal_copies where participant_id = new.id and public_key is distinct from new.public_key;
  delete from public.room_key_advance_requests where participant_id = new.id and public_key is distinct from new.public_key;
  delete from public.verified_key_lead_advance_requests where participant_id = new.id and public_key is distinct from new.public_key;
  return null;
end;
$$;

create trigger advance_requests_follow_public_key
  after update of public_key on participants
  for each row when (old.public_key is distinct from new.public_key)
  execute function cva_advance_requests_follow_public_key();

create function cva_advance_requests_follow_standing() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if (old.is_organizer or old.co_organizer_state = 'accepted') and not (new.is_organizer or new.co_organizer_state = 'accepted') then
    delete from public.room_key_advance_requests where participant_id = new.id;
    delete from public.verified_key_lead_advance_requests where participant_id = new.id;
  end if;
  return null;
end;
$$;

create trigger advance_requests_follow_standing
  after update of is_organizer, co_organizer_state on participants
  for each row when ((old.is_organizer, old.co_organizer_state) is distinct from (new.is_organizer, new.co_organizer_state))
  execute function cva_advance_requests_follow_standing();

-- Down Migration

drop trigger if exists advance_requests_follow_standing on participants;
drop function if exists cva_advance_requests_follow_standing();
drop trigger if exists advance_requests_follow_public_key on participants;
drop function if exists cva_advance_requests_follow_public_key();
drop table if exists verified_key_lead_advance_requests;
drop table if exists room_key_advance_requests;
drop table if exists group_key_renewal_copies;
drop table if exists group_key_advance_requests;
