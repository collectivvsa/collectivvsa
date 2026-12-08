-- Extends the web server's guard on the groups table: while a group is under a legal hold, the web server
-- may change only its freeze flag, and may not delete it.
-- Up Migration

-- Applies only to cva_api. A held row is compared as a whole, so every column is covered without being
-- listed.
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

drop trigger if exists cva_api_initiatives_immutable_guard on initiatives;
create trigger cva_api_initiatives_immutable_guard
  before update or delete on initiatives
  for each row execute function cva_guard_initiatives_api_immutable();

-- Down Migration

create or replace function cva_guard_initiatives_api_immutable() returns trigger
language plpgsql
set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$
begin
  if current_user = 'cva_api' then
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
  end if;
  return new;
end;
$$;

drop trigger if exists cva_api_initiatives_immutable_guard on initiatives;
create trigger cva_api_initiatives_immutable_guard
  before update on initiatives
  for each row execute function cva_guard_initiatives_api_immutable();
