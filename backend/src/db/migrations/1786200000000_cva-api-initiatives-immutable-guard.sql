-- Adds a trigger that stops the web server from changing a group's legal hold or its key references, or
-- from setting its status to closing.
-- Up Migration

-- Applies only when the database user is cva_api. Other roles pass through.
create or replace function cva_guard_initiatives_api_immutable() returns trigger as $$
begin
  if current_user = 'cva_api' then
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
$$ language plpgsql;

create trigger cva_api_initiatives_immutable_guard
  before update on initiatives
  for each row
  execute function cva_guard_initiatives_api_immutable();

-- Down Migration

drop trigger if exists cva_api_initiatives_immutable_guard on initiatives;
drop function if exists cva_guard_initiatives_api_immutable();
