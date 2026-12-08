-- End-to-end encryption, the Verified chat's key, for the organizing team and the members it verified in
-- person. These tables hold only the team's copies. A verified member's are in their organizing record,
-- under the content key.
-- Up Migration

-- One row per epoch of the Verified chat's key, with when the next one is due. No maker and no time are
-- kept.
create table verified_key_epochs (
  initiative_id text not null references initiatives(id) on delete cascade,
  epoch integer not null check (epoch >= 1),
  renew_due_at timestamptz,
  primary key (initiative_id, epoch)
);

-- An organizer's or co-organizer's own copy, sealed so only their private key opens it, under the public
-- key on their record.
create table verified_key_lead_grants (
  initiative_id text not null,
  epoch integer not null,
  participant_id uuid not null references participants(id) on delete cascade,
  public_key text not null,
  sealed_key text not null check (sealed_key ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  granted_at timestamptz not null default now(),
  primary key (initiative_id, epoch, participant_id),
  foreign key (initiative_id, epoch) references verified_key_epochs (initiative_id, epoch) on delete cascade
);
create index verified_key_lead_grants_participant_idx on verified_key_lead_grants (participant_id);

-- A copy one organizer's app left for another, tagged under the room key. Neither who left it nor when is
-- kept.
create table verified_key_lead_hand_overs (
  initiative_id text not null,
  epoch integer not null,
  to_participant_id uuid not null references participants(id) on delete cascade,
  to_public_key text not null,
  sealed_key text not null check (sealed_key ~ '^v2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$'),
  primary key (initiative_id, epoch, to_participant_id),
  foreign key (initiative_id, epoch) references verified_key_epochs (initiative_id, epoch) on delete cascade
);
create index verified_key_lead_hand_overs_to_idx on verified_key_lead_hand_overs (to_participant_id);

-- Only the web server may read and write these tables.
grant select, insert, update, delete on verified_key_epochs to cva_api;
grant select, insert, update, delete on verified_key_lead_grants to cva_api;
grant select, insert, update, delete on verified_key_lead_hand_overs to cva_api;

-- When a member's public key changes, deletes the team's copies sealed to any other key.
create function cva_verified_keys_follow_public_key() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  delete from public.verified_key_lead_grants where participant_id = new.id and public_key is distinct from new.public_key;
  delete from public.verified_key_lead_hand_overs where to_participant_id = new.id and to_public_key is distinct from new.public_key;
  return null;
end;
$$;

create trigger verified_keys_follow_public_key
  after update of public_key on participants
  for each row when (old.public_key is distinct from new.public_key)
  execute function cva_verified_keys_follow_public_key();

-- When someone stops being the organizer or an accepted co-organizer, deletes their copies and those left
-- for them, and makes the next key due at once.
create function cva_verified_keys_follow_standing() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  was_lead boolean := old.is_organizer or old.co_organizer_state = 'accepted';
  is_lead boolean := new.is_organizer or new.co_organizer_state = 'accepted';
begin
  if was_lead and not is_lead then
    delete from public.verified_key_lead_grants where participant_id = new.id;
    delete from public.verified_key_lead_hand_overs where to_participant_id = new.id;
    update public.verified_key_epochs e
       set renew_due_at = least(coalesce(e.renew_due_at, 'infinity'::timestamptz), now())
     where e.initiative_id = new.initiative_id
       and e.epoch = (select max(m.epoch) from public.verified_key_epochs m where m.initiative_id = new.initiative_id);
  end if;
  return null;
end;
$$;

create trigger verified_keys_follow_standing
  after update of is_organizer, co_organizer_state on participants
  for each row when ((old.is_organizer, old.co_organizer_state) is distinct from (new.is_organizer, new.co_organizer_state))
  execute function cva_verified_keys_follow_standing();

-- When member records are deleted, the next key is due at once if one was the organizer or a co-organizer,
-- and within a day otherwise, since any member might have been verified.
create function cva_verified_key_renewal_after_leave() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.verified_key_epochs e
     set renew_due_at = least(coalesce(e.renew_due_at, 'infinity'::timestamptz), g.due)
    from (select initiative_id,
                 case when bool_or(is_organizer or co_organizer_state = 'accepted') then now() else now() + interval '1 day' end as due
            from gone group by initiative_id) g
   where e.initiative_id = g.initiative_id
     and e.epoch = (select max(m.epoch) from public.verified_key_epochs m where m.initiative_id = g.initiative_id);
  return null;
end;
$$;

create trigger verified_key_renewal_after_leave
  after delete on participants
  referencing old table as gone
  for each statement
  execute function cva_verified_key_renewal_after_leave();

-- Down Migration

drop trigger if exists verified_key_renewal_after_leave on participants;
drop function if exists cva_verified_key_renewal_after_leave();
drop trigger if exists verified_keys_follow_standing on participants;
drop function if exists cva_verified_keys_follow_standing();
drop trigger if exists verified_keys_follow_public_key on participants;
drop function if exists cva_verified_keys_follow_public_key();
drop table if exists verified_key_lead_hand_overs;
drop table if exists verified_key_lead_grants;
drop table if exists verified_key_epochs;
