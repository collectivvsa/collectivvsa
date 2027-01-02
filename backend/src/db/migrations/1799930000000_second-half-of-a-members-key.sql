-- Makes room for a second kind of key (ML-KEM-768) beside each member's P-256 key, so what is handed over or
-- kept can be locked by both. Nothing is written here until a member's app makes its second half.
-- Up Migration

-- The ML-KEM public key, the member's own signature over it, and the random bytes it is made from, sealed in the
-- browser under the member's password, recovery code or organizer key. We cannot open them.
create table member_second_keys (
  participant_id uuid primary key references participants(id) on delete cascade,
  initiative_id text not null references initiatives(id) on delete cascade,
  public_key text not null,
  kem_public_key text not null check (kem_public_key ~ '^[A-Za-z0-9_-]+$' and length(kem_public_key) = 1579),
  signature text not null check (signature ~ '^[A-Za-z0-9_-]{86}$'),
  sealed_by_password text check (sealed_by_password ~ '^w1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{150}$'),
  sealed_by_recovery text check (sealed_by_recovery ~ '^w1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{150}$'),
  sealed_by_key text check (sealed_by_key ~ '^w1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{150}$'),
  sealed_by_key_recovery text check (sealed_by_key_recovery ~ '^w1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{150}$'),
  pending_by_password text check (pending_by_password ~ '^w1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{150}$')
);
create index member_second_keys_initiative_idx on member_second_keys (initiative_id);

-- Only the web server may read and write these.
grant select, insert, update, delete on member_second_keys to cva_api;

-- When a member's P-256 key changes, their second half goes with it. When one of their locked private keys is
-- replaced, the second half sealed under the same secret is emptied, so an old one never stands beside a new one.
create function cva_second_keys_follow_member() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.public_key is distinct from old.public_key then
    delete from public.member_second_keys where participant_id = new.id and public_key is distinct from new.public_key;
  end if;
  if new.private_key_by_password is distinct from old.private_key_by_password then
    update public.member_second_keys set sealed_by_password = null where participant_id = new.id and sealed_by_password is not null;
  end if;
  if new.private_key_by_recovery is distinct from old.private_key_by_recovery then
    update public.member_second_keys set sealed_by_recovery = null where participant_id = new.id and sealed_by_recovery is not null;
  end if;
  return null;
end;
$$;
create trigger second_keys_follow_member
  after update of public_key, private_key_by_password, private_key_by_recovery on participants
  for each row execute function cva_second_keys_follow_member();

create function cva_second_keys_follow_credential() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.private_key_by_key is distinct from old.private_key_by_key then
    update public.member_second_keys set sealed_by_key = null where participant_id = new.participant_id and sealed_by_key is not null;
  end if;
  if new.private_key_by_recovery is distinct from old.private_key_by_recovery then
    update public.member_second_keys set sealed_by_key_recovery = null where participant_id = new.participant_id and sealed_by_key_recovery is not null;
  end if;
  return null;
end;
$$;
create trigger second_keys_follow_credential
  after update of private_key_by_key, private_key_by_recovery on organizer_credentials
  for each row execute function cva_second_keys_follow_credential();

-- The copy made for an undecided handover or return goes when that is decided, withdrawn or runs out.
create function cva_second_keys_drop_pending() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  who uuid;
begin
  who := case when tg_table_name = 'organizer_handover_offers' then (to_jsonb(new) ->> 'from_participant_id')::uuid
              else (to_jsonb(new) ->> 'participant_id')::uuid end;
  update public.member_second_keys set pending_by_password = null where participant_id = who and pending_by_password is not null;
  return null;
end;
$$;
create trigger second_keys_drop_pending
  after update of outgoing_password_hash on organizer_handover_offers
  for each row when (old.outgoing_password_hash is not null and new.outgoing_password_hash is null and new.status <> 'accepted')
  execute function cva_second_keys_drop_pending();
create trigger second_keys_drop_pending
  after update of pending_password_hash on organizer_returns
  for each row when (old.pending_password_hash is not null and new.pending_password_hash is null and new.status <> 'completed')
  execute function cva_second_keys_drop_pending();

-- Checked when a change is saved: every secret that opens a member's locked key must open their second half too, or
-- the whole change is refused. A second half left with no secret at all is deleted.
create function cva_second_keys_whole() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  who uuid;
  r record;
begin
  who := (case when tg_table_name = 'participants' then to_jsonb(new) ->> 'id' else to_jsonb(new) ->> 'participant_id' end)::uuid;
  select p.private_key_by_password is not null as by_password,
         p.private_key_by_recovery is not null as by_recovery,
         exists (select 1 from public.organizer_credentials c where c.participant_id = p.id and c.private_key_by_key is not null) as by_key,
         exists (select 1 from public.organizer_credentials c where c.participant_id = p.id and c.private_key_by_recovery is not null) as by_key_recovery,
         s.sealed_by_password, s.sealed_by_recovery, s.sealed_by_key, s.sealed_by_key_recovery
    into r
    from public.participants p join public.member_second_keys s on s.participant_id = p.id and s.public_key = p.public_key
   where p.id = who;
  if not found then
    return null;
  end if;
  if not (r.by_password or r.by_recovery or r.by_key or r.by_key_recovery) then
    delete from public.member_second_keys where participant_id = who;
    return null;
  end if;
  if (r.by_password and r.sealed_by_password is null) or (r.by_recovery and r.sealed_by_recovery is null)
     or (r.by_key and r.sealed_by_key is null) or (r.by_key_recovery and r.sealed_by_key_recovery is null) then
    raise exception 'a secret that opens this member''s key does not open their second half' using errcode = 'CVA02';
  end if;
  return null;
end;
$$;
create constraint trigger second_keys_whole
  after insert or update on member_second_keys
  deferrable initially deferred
  for each row execute function cva_second_keys_whole();
create constraint trigger second_keys_whole
  after update of public_key, private_key_by_password, private_key_by_recovery on participants
  deferrable initially deferred
  for each row execute function cva_second_keys_whole();
create constraint trigger second_keys_whole
  after insert or update of private_key_by_key, private_key_by_recovery on organizer_credentials
  deferrable initially deferred
  for each row execute function cva_second_keys_whole();

-- Once a member has a second half, their own copies are saved in the newer form only, so an app that has
-- not been updated cannot put an older copy over a newer one.
create function cva_refuse_older_own_copy() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  who uuid;
  copy text;
  is_older boolean;
begin
  if tg_table_name = 'participants' then
    who := (to_jsonb(new) ->> 'id')::uuid;
    copy := to_jsonb(new) ->> 'sign_private_locked';
    is_older := copy like 'k1.%';
  else
    who := (to_jsonb(new) ->> 'participant_id')::uuid;
    copy := coalesce(to_jsonb(new) ->> 'sealed_key', to_jsonb(new) ->> 'locked', to_jsonb(new) ->> 'words_locked');
    is_older := copy like 's1.%';
  end if;
  if is_older and exists (
    select 1 from public.member_second_keys s join public.participants p on p.id = s.participant_id
     where s.participant_id = who and s.public_key = p.public_key
  ) then
    raise exception 'an older form may not be saved for a member who has a second half' using errcode = 'CVA01';
  end if;
  return new;
end;
$$;
create trigger refuse_older_own_copy before insert or update of sealed_key on group_key_grants
  for each row execute function cva_refuse_older_own_copy();
create trigger refuse_older_own_copy before insert or update of sealed_key on room_key_grants
  for each row execute function cva_refuse_older_own_copy();
create trigger refuse_older_own_copy before insert or update of sealed_key on verified_key_lead_grants
  for each row execute function cva_refuse_older_own_copy();
create trigger refuse_older_own_copy before insert or update of locked on member_known_keys
  for each row execute function cva_refuse_older_own_copy();
create trigger refuse_older_own_copy before insert or update of words_locked on group_key_requests
  for each row execute function cva_refuse_older_own_copy();
create trigger refuse_older_own_copy before update of sign_private_locked on participants
  for each row when (new.sign_private_locked is distinct from old.sign_private_locked)
  execute function cva_refuse_older_own_copy();

-- The team's key gains an ML-KEM key too: its public half, its private half sealed under the room key, and a
-- signature by that epoch's own signing key. All three or none, added once by one of the organizers' apps.
alter table team_key_epochs
  add column kem_public_key text check (kem_public_key ~ '^[A-Za-z0-9_-]+$' and length(kem_public_key) = 1579),
  add column kem_sealed_private text check (kem_sealed_private ~ '^r2\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$' and length(kem_sealed_private) <= 400),
  add column kem_signature text check (kem_signature ~ '^[A-Za-z0-9_-]{86}$'),
  add constraint team_key_epochs_kem_whole
    check (num_nonnulls(kem_public_key, kem_sealed_private, kem_signature) in (0, 3));

-- The stored copies may now be in the form locked by both kinds of key, beside the form used until now.
alter table group_key_hand_overs drop constraint group_key_hand_overs_sealed_key_check, add constraint group_key_hand_overs_sealed_key_check
  check (sealed_key ~ '^(v2(\.[A-Za-z0-9_-]+){3}|v3(\.[A-Za-z0-9_-]+){4})\.[A-Za-z0-9_-]{43}$');
alter table group_key_renewal_copies drop constraint group_key_renewal_copies_sealed_key_check, add constraint group_key_renewal_copies_sealed_key_check
  check (sealed_key ~ '^(v2(\.[A-Za-z0-9_-]+){3}|v3(\.[A-Za-z0-9_-]+){4})\.[A-Za-z0-9_-]{43}$');
alter table room_key_hand_overs drop constraint room_key_hand_overs_sealed_key_check, add constraint room_key_hand_overs_sealed_key_check
  check (sealed_key ~ '^(v2(\.[A-Za-z0-9_-]+){3}|v3(\.[A-Za-z0-9_-]+){4})\.[A-Za-z0-9_-]{43}$');
alter table verified_key_lead_hand_overs drop constraint verified_key_lead_hand_overs_sealed_key_check, add constraint verified_key_lead_hand_overs_sealed_key_check
  check (sealed_key ~ '^(v2(\.[A-Za-z0-9_-]+){3}|v3(\.[A-Za-z0-9_-]+){4})\.[A-Za-z0-9_-]{43}$');
alter table group_key_grants drop constraint group_key_grants_sealed_key_check, add constraint group_key_grants_sealed_key_check
  check (sealed_key ~ '^s[12]\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');
alter table room_key_grants drop constraint room_key_grants_sealed_key_check, add constraint room_key_grants_sealed_key_check
  check (sealed_key ~ '^s[12]\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');
alter table verified_key_lead_grants drop constraint verified_key_lead_grants_sealed_key_check, add constraint verified_key_lead_grants_sealed_key_check
  check (sealed_key ~ '^s[12]\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');
alter table group_key_requests drop constraint group_key_requests_words_locked_check, add constraint group_key_requests_words_locked_check
  check (words_locked ~ '^s[12]\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');
alter table member_known_keys drop constraint member_known_keys_locked_check, add constraint member_known_keys_locked_check
  check (locked ~ '^s[12]\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' and length(locked) <= 400000);
alter table participants drop constraint participants_sign_private_locked_shape, add constraint participants_sign_private_locked_shape
  check (sign_private_locked is null or (sign_private_locked ~ '^k[12]\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' and length(sign_private_locked) <= 1000));

-- Down Migration

lock table organizer_credentials, participants, member_second_keys, team_key_epochs in access exclusive mode;
do $$
begin
  if exists (select 1 from member_second_keys) or exists (select 1 from team_key_epochs where kem_public_key is not null) then
    raise exception 'members have second halves: undoing this would delete the only keys to what they have sealed since';
  end if;
end;
$$;
alter table participants drop constraint participants_sign_private_locked_shape, add constraint participants_sign_private_locked_shape
  check (sign_private_locked is null or (sign_private_locked ~ '^k1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' and length(sign_private_locked) <= 1000));
alter table member_known_keys drop constraint member_known_keys_locked_check, add constraint member_known_keys_locked_check
  check (locked ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' and length(locked) <= 400000);
alter table group_key_requests drop constraint group_key_requests_words_locked_check, add constraint group_key_requests_words_locked_check
  check (words_locked ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');
alter table verified_key_lead_grants drop constraint verified_key_lead_grants_sealed_key_check, add constraint verified_key_lead_grants_sealed_key_check
  check (sealed_key ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');
alter table room_key_grants drop constraint room_key_grants_sealed_key_check, add constraint room_key_grants_sealed_key_check
  check (sealed_key ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');
alter table group_key_grants drop constraint group_key_grants_sealed_key_check, add constraint group_key_grants_sealed_key_check
  check (sealed_key ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');
alter table verified_key_lead_hand_overs drop constraint verified_key_lead_hand_overs_sealed_key_check, add constraint verified_key_lead_hand_overs_sealed_key_check
  check (sealed_key ~ '^v2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$');
alter table room_key_hand_overs drop constraint room_key_hand_overs_sealed_key_check, add constraint room_key_hand_overs_sealed_key_check
  check (sealed_key ~ '^v2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$');
alter table group_key_renewal_copies drop constraint group_key_renewal_copies_sealed_key_check, add constraint group_key_renewal_copies_sealed_key_check
  check (sealed_key ~ '^v2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$');
alter table group_key_hand_overs drop constraint group_key_hand_overs_sealed_key_check, add constraint group_key_hand_overs_sealed_key_check
  check (sealed_key ~ '^v2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$');
alter table team_key_epochs drop constraint team_key_epochs_kem_whole, drop column kem_signature, drop column kem_sealed_private, drop column kem_public_key;
drop trigger refuse_older_own_copy on participants;
drop trigger refuse_older_own_copy on group_key_requests;
drop trigger refuse_older_own_copy on member_known_keys;
drop trigger refuse_older_own_copy on verified_key_lead_grants;
drop trigger refuse_older_own_copy on room_key_grants;
drop trigger refuse_older_own_copy on group_key_grants;
drop function cva_refuse_older_own_copy();
drop trigger second_keys_drop_pending on organizer_returns;
drop trigger second_keys_drop_pending on organizer_handover_offers;
drop function cva_second_keys_drop_pending();
drop trigger second_keys_follow_credential on organizer_credentials;
drop function cva_second_keys_follow_credential();
drop trigger second_keys_follow_member on participants;
drop function cva_second_keys_follow_member();
drop trigger second_keys_whole on organizer_credentials;
drop trigger second_keys_whole on participants;
drop table member_second_keys;
drop function cva_second_keys_whole();
