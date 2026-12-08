-- Gives each person on the organizing team a signing key, and every team key its maker's signature, so
-- members' apps take a team key only from someone they checked by comparing words.
-- Up Migration

-- The public half of the person's ECDSA P-256 signing key, and its private half locked in the browser
-- under their own key, which the server cannot open.
alter table participants add column sign_public_key text;
alter table participants add column sign_private_locked text;
-- Checks the shape of both halves, and that neither is stored without the other.
alter table participants add constraint participants_sign_public_key_shape
  check (sign_public_key is null or sign_public_key ~ '^[A-Za-z0-9_-]{40,200}$');
alter table participants add constraint participants_sign_private_locked_shape
  check (sign_private_locked is null or (sign_private_locked ~ '^k1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' and length(sign_private_locked) <= 1000));
alter table participants add constraint participants_sign_key_whole
  check ((sign_public_key is null) = (sign_private_locked is null));
-- Only the web server may read them.
grant select (sign_public_key, sign_private_locked) on participants to cva_api;

-- The maker's signature over the group, the epoch and the team key's public halves. The maker is not
-- stored.
alter table team_key_epochs add column maker_signature text check (maker_signature ~ '^[A-Za-z0-9_-]{40,200}$');

-- Clears both halves of the signing key in the same change that ends a person's place on the organizing
-- team or replaces their own key pair.
create function cva_clear_sign_key() returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if (not (new.is_organizer or new.co_organizer_state = 'accepted'))
     or new.public_key is distinct from old.public_key then
    new.sign_public_key := null;
    new.sign_private_locked := null;
  end if;
  return new;
end;
$$;

create trigger cva_clear_sign_key
  before update of is_organizer, co_organizer_state, public_key on participants
  for each row when (
    (old.is_organizer, old.co_organizer_state, old.public_key) is distinct from (new.is_organizer, new.co_organizer_state, new.public_key)
  )
  execute function cva_clear_sign_key();

-- Under a legal hold, the signing key may also be made, replaced or cleared, when nothing else on the
-- record changes.
create or replace function cva_reject_write_under_legal_hold() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
  credential_columns constant text[] := array[
    'password_hash',
    'recovery_selector',
    'recovery_verifier_hash',
    'recovery_code_acknowledged',
    'auth_generation',
    'spent_recovery_selector',
    'spent_recovery_verifier_hash',
    'spent_recovery_at',
    'password_salt',
    'public_key',
    'private_key_by_password',
    'private_key_by_recovery',
    'username_hash_digest',
    'username_hash_enc',
    'sign_public_key',
    'sign_private_locked'
  ];
begin
  if current_user not in ('cva_api', 'cva_close_worker') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.initiative_id is distinct from old.initiative_id then
    raise exception '% may not re-parent %.initiative_id (audit round 27)', current_user, tg_table_name;
  end if;
  iid := case when tg_op = 'DELETE' then old.initiative_id else new.initiative_id end;
  if cva_read_hold_serialized(iid, current_user) then
    if tg_op = 'UPDATE'
       and tg_table_name = 'participants'
       and (to_jsonb(old) - credential_columns) = (to_jsonb(new) - credential_columns) then
      return new;
    end if;
    raise exception '% may not % % under a legal hold — preserved evidence is immutable (audit round 25/27; close worker added 2026-10-04)', current_user, tg_op, tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Down Migration

create or replace function cva_reject_write_under_legal_hold() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
declare
  iid text;
  credential_columns constant text[] := array[
    'password_hash',
    'recovery_selector',
    'recovery_verifier_hash',
    'recovery_code_acknowledged',
    'auth_generation',
    'spent_recovery_selector',
    'spent_recovery_verifier_hash',
    'spent_recovery_at',
    'password_salt',
    'public_key',
    'private_key_by_password',
    'private_key_by_recovery',
    'username_hash_digest',
    'username_hash_enc'
  ];
begin
  if current_user not in ('cva_api', 'cva_close_worker') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' and new.initiative_id is distinct from old.initiative_id then
    raise exception '% may not re-parent %.initiative_id (audit round 27)', current_user, tg_table_name;
  end if;
  iid := case when tg_op = 'DELETE' then old.initiative_id else new.initiative_id end;
  if cva_read_hold_serialized(iid, current_user) then
    if tg_op = 'UPDATE'
       and tg_table_name = 'participants'
       and (to_jsonb(old) - credential_columns) = (to_jsonb(new) - credential_columns) then
      return new;
    end if;
    raise exception '% may not % % under a legal hold — preserved evidence is immutable (audit round 25/27; close worker added 2026-10-04)', current_user, tg_op, tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists cva_clear_sign_key on participants;
drop function if exists cva_clear_sign_key();
alter table team_key_epochs drop column if exists maker_signature;
alter table participants drop constraint if exists participants_sign_key_whole;
alter table participants drop constraint if exists participants_sign_private_locked_shape;
alter table participants drop constraint if exists participants_sign_public_key_shape;
alter table participants drop column if exists sign_private_locked;
alter table participants drop column if exists sign_public_key;
