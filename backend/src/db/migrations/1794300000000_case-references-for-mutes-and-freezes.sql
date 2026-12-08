-- Adds the case reference behind an operator's mute of a member and behind a safety freeze of a group, so
-- members can quote it when they contact the operators. It is the report case's existing random reference
-- and names nobody.
-- Up Migration

alter table participants add column operator_mute_ref uuid;
alter table initiatives add column frozen_ref uuid;

-- The web server may read and set both. The operator console and the notification sender cannot read them.
grant select (operator_mute_ref), update (operator_mute_ref) on participants to cva_api;
grant select (frozen_ref), update (frozen_ref) on initiatives to cva_api;

-- For the web server, the guard on a group's own record refuses changing its legal hold, key references or
-- closing state, any change once closing has begun, and under a hold any change but the freeze and its
-- case reference.
create or replace function cva_guard_initiatives_api_immutable() returns trigger
language plpgsql
set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$
declare
  probe public.initiatives%rowtype;
begin
  if current_user <> 'cva_api' then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.legal_hold then
      raise exception 'cva_api may not DELETE an initiative under a legal hold — preserved evidence is immutable (audit 2026-08-11 C-1)';
    end if;
    return old;
  end if;

  if old.status = 'closing' then
    raise exception 'cva_api may not modify an initiative already in the closing shred state (audit round 25)';
  end if;
  if new.legal_hold is distinct from old.legal_hold then
    raise exception 'cva_api may not modify initiatives.legal_hold — legal holds are set only by the two-approver compliance path (audit round 24)';
  end if;
  if new.content_dek_ref is distinct from old.content_dek_ref then
    raise exception 'cva_api may not modify initiatives.content_dek_ref — DEK refs are immutable after creation (audit round 24)';
  end if;
  if new.contact_dek_ref is distinct from old.contact_dek_ref then
    raise exception 'cva_api may not modify initiatives.contact_dek_ref — DEK refs are immutable after creation (audit round 24)';
  end if;
  if new.status = 'closing' and old.status is distinct from 'closing' then
    raise exception 'cva_api may not set initiatives.status = closing — only the close worker enters the crypto-shred state (audit round 24)';
  end if;

  if old.legal_hold then
    probe := new;
    probe.frozen := old.frozen;
    probe.frozen_ref := old.frozen_ref;
    if probe is distinct from old then
      raise exception 'cva_api may not modify an initiative under a legal hold — preserved evidence is immutable; only the moderation freeze flag may change (audit 2026-08-11 C-1)';
    end if;
  end if;

  return new;
end;
$$;

-- Down Migration

create or replace function cva_guard_initiatives_api_immutable() returns trigger
language plpgsql
set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$
declare
  probe public.initiatives%rowtype;
begin
  if current_user <> 'cva_api' then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.legal_hold then
      raise exception 'cva_api may not DELETE an initiative under a legal hold — preserved evidence is immutable (audit 2026-08-11 C-1)';
    end if;
    return old;
  end if;

  if old.status = 'closing' then
    raise exception 'cva_api may not modify an initiative already in the closing shred state (audit round 25)';
  end if;
  if new.legal_hold is distinct from old.legal_hold then
    raise exception 'cva_api may not modify initiatives.legal_hold — legal holds are set only by the two-approver compliance path (audit round 24)';
  end if;
  if new.content_dek_ref is distinct from old.content_dek_ref then
    raise exception 'cva_api may not modify initiatives.content_dek_ref — DEK refs are immutable after creation (audit round 24)';
  end if;
  if new.contact_dek_ref is distinct from old.contact_dek_ref then
    raise exception 'cva_api may not modify initiatives.contact_dek_ref — DEK refs are immutable after creation (audit round 24)';
  end if;
  if new.status = 'closing' and old.status is distinct from 'closing' then
    raise exception 'cva_api may not set initiatives.status = closing — only the close worker enters the crypto-shred state (audit round 24)';
  end if;

  if old.legal_hold then
    probe := new;
    probe.frozen := old.frozen;
    if probe is distinct from old then
      raise exception 'cva_api may not modify an initiative under a legal hold — preserved evidence is immutable; only the moderation freeze flag may change (audit 2026-08-11 C-1)';
    end if;
  end if;

  return new;
end;
$$;

revoke select (frozen_ref), update (frozen_ref) on initiatives from cva_api;
revoke select (operator_mute_ref), update (operator_mute_ref) on participants from cva_api;

alter table initiatives drop column if exists frozen_ref;
alter table participants drop column if exists operator_mute_ref;
