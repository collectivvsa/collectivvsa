-- Under a legal hold, keeps unchanged the username sign-in index of a member whose name is stored only
-- sealed, since the legal-request tools' export includes that index for such members.
-- Up Migration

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
      return new;
    end if;
    raise exception '% may not % % under a legal hold — preserved evidence is immutable (audit round 25/27; close worker added 2026-10-04)', current_user, tg_op, tg_table_name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
