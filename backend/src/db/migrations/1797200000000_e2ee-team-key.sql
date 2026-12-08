-- End-to-end encryption, the team key: a member's team conversation is sealed in the browser to the team's
-- public key and to the member's own. The team's private halves are stored sealed under the room key.
-- Up Migration

-- One row per team key epoch: two public halves (to seal to, and to check the next signature), both
-- private halves sealed under a room key, an HMAC under a key from the group key, and a signature.
create table team_key_epochs (
  initiative_id text not null references initiatives(id) on delete cascade,
  epoch integer not null check (epoch >= 1),
  public_key text not null check (public_key ~ '^[A-Za-z0-9_-]{40,200}$'),
  verify_key text not null check (verify_key ~ '^[A-Za-z0-9_-]{40,200}$'),
  sealed_private text not null check (sealed_private ~ '^r1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' and length(sealed_private) <= 2000),
  room_epoch integer not null check (room_epoch >= 1),
  group_epoch integer not null check (group_epoch >= 1),
  group_tag text not null check (group_tag ~ '^[A-Za-z0-9_-]{43}$'),
  signature text check (signature ~ '^[A-Za-z0-9_-]{40,200}$'),
  renew_due_at timestamptz,
  primary key (initiative_id, epoch)
);

-- Only the web server may read and write it.
grant select, insert, update, delete on team_key_epochs to cva_api;

-- Whether a team message was sealed in the browser. The stored body is also encrypted under the content
-- key, which the server holds, but the sealed text inside needs the team's or the member's private key.
alter table team_messages add column body_sealed boolean not null default false;

-- When someone stops being the organizer or an accepted co-organizer, the next team key is due at once.
create function cva_team_key_due_after_standing() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if (old.is_organizer or old.co_organizer_state = 'accepted') and not (new.is_organizer or new.co_organizer_state = 'accepted') then
    update public.team_key_epochs e
       set renew_due_at = least(coalesce(e.renew_due_at, 'infinity'::timestamptz), now())
     where e.initiative_id = new.initiative_id
       and e.epoch = (select max(m.epoch) from public.team_key_epochs m where m.initiative_id = new.initiative_id);
  end if;
  return null;
end;
$$;

create trigger team_key_due_after_standing
  after update of is_organizer, co_organizer_state on participants
  for each row when ((old.is_organizer, old.co_organizer_state) is distinct from (new.is_organizer, new.co_organizer_state))
  execute function cva_team_key_due_after_standing();

-- When an organizer's or co-organizer's record is deleted, the next team key is due at once.
create function cva_team_key_due_after_leave() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.team_key_epochs e
     set renew_due_at = least(coalesce(e.renew_due_at, 'infinity'::timestamptz), now())
    from (select distinct initiative_id from gone where is_organizer or co_organizer_state = 'accepted') g
   where e.initiative_id = g.initiative_id
     and e.epoch = (select max(m.epoch) from public.team_key_epochs m where m.initiative_id = g.initiative_id);
  return null;
end;
$$;

create trigger team_key_due_after_leave
  after delete on participants
  referencing old table as gone
  for each statement
  execute function cva_team_key_due_after_leave();

-- Down Migration

drop trigger if exists team_key_due_after_leave on participants;
drop function if exists cva_team_key_due_after_leave();
drop trigger if exists team_key_due_after_standing on participants;
drop function if exists cva_team_key_due_after_standing();
alter table team_messages drop column if exists body_sealed;
drop table if exists team_key_epochs;
