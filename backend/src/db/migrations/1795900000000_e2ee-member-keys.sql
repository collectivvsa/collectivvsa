-- End-to-end encryption, a member's keys: their public key, and their private key locked in the browser
-- under keys derived from the password and from the recovery code, which never leave the browser. Also a
-- per-session unlock value.
-- Up Migration

-- The salt for the password, the P-256 public key, and the private key locked with AES-GCM under keys from
-- the password and from the recovery code. With a salt set, the password hash is argon2id of a value the
-- browser derives.
alter table participants
  add column password_salt text,
  add column public_key text,
  add column private_key_by_password text,
  add column private_key_by_recovery text;

-- Checks each value's shape, and that a locked key has its public key and a password copy has its salt.
alter table participants add constraint participants_password_salt_shape
  check (password_salt is null or password_salt ~ '^[A-Za-z0-9_-]{22}$');
alter table participants add constraint participants_locked_key_shape
  check ((private_key_by_password is null or private_key_by_password ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$')
     and (private_key_by_recovery is null or private_key_by_recovery ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'));
alter table participants add constraint participants_locked_key_has_public
  check ((private_key_by_password is null and private_key_by_recovery is null) or public_key is not null);
alter table participants add constraint participants_password_copy_has_salt
  check (private_key_by_password is null or password_salt is not null);

-- Only the web server may read these. The operator console, the notification sender and the closing
-- process cannot.
grant select (password_salt, public_key, private_key_by_password, private_key_by_recovery) on participants to cva_api;

-- Per session: 32 random bytes the server makes at sign-in, keeps with the session and returns with each
-- refresh. From them the browser derives the lock on its device copy of the private key.
alter table refresh_tokens add column unlock_secret bytea;
alter table refresh_tokens add constraint refresh_tokens_unlock_secret_length
  check (unlock_secret is null or octet_length(unlock_secret) = 32);

-- Under a legal hold, a credential recovery may also replace the member's salt and keys, when nothing else
-- on the record changes.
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
    'private_key_by_recovery'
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
    'spent_recovery_at'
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

alter table refresh_tokens drop constraint if exists refresh_tokens_unlock_secret_length;
alter table refresh_tokens drop column if exists unlock_secret;

revoke select (password_salt, public_key, private_key_by_password, private_key_by_recovery) on participants from cva_api;
alter table participants drop constraint if exists participants_password_copy_has_salt;
alter table participants drop constraint if exists participants_locked_key_has_public;
alter table participants drop constraint if exists participants_locked_key_shape;
alter table participants drop constraint if exists participants_password_salt_shape;
alter table participants
  drop column if exists private_key_by_recovery,
  drop column if exists private_key_by_password,
  drop column if exists public_key,
  drop column if exists password_salt;
