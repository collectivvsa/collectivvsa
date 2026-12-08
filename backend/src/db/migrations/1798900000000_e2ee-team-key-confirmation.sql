-- Adds the organizing team's signed confirmation of a member's new key, so apps that trust the team's key
-- accept it. Stored under the group's content key, with no record of who confirmed it or when.
-- Up Migration

-- The newest confirmation: the key's fingerprint, the team key epoch and the team's signature, encrypted
-- under the content key. Only the web server may read it.
alter table participants add column key_confirmed_enc bytea;
grant select (key_confirmed_enc) on participants to cva_api;

-- Clears the confirmation in the same change that replaces the member's key pair.
create function cva_clear_key_confirmation() returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.public_key is distinct from old.public_key then
    new.key_confirmed_enc := null;
  end if;
  return new;
end;
$$;

create trigger cva_clear_key_confirmation
  before update of public_key on participants
  for each row when (old.public_key is distinct from new.public_key)
  execute function cva_clear_key_confirmation();

-- Under a legal hold, the confirmation may also be made or cleared, when nothing else on the record
-- changes.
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
    'sign_private_locked',
    'key_confirmed_enc'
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
      if (to_jsonb(old) ->> 'username_enc') is null
         and (to_jsonb(old) -> 'username_hash_digest') is distinct from (to_jsonb(new) -> 'username_hash_digest') then
        raise exception '% may not change the username digest of a member whose name is held only sealed, under a legal hold (round 2, DT6)', current_user;
      end if;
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
      if (to_jsonb(old) ->> 'username_enc') is null
         and (to_jsonb(old) -> 'username_hash_digest') is distinct from (to_jsonb(new) -> 'username_hash_digest') then
        raise exception '% may not change the username digest of a member whose name is held only sealed, under a legal hold (round 2, DT6)', current_user;
      end if;
      return new;
    end if;
    raise exception '% may not % % under a legal hold — preserved evidence is immutable (audit round 25/27; close worker added 2026-10-04)', current_user, tg_op, tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists cva_clear_key_confirmation on participants;
drop function if exists cva_clear_key_confirmation();
alter table participants drop column if exists key_confirmed_enc;
