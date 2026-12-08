-- Replaces the copy function with one that moves the organizer's contact: it fills in the former
-- organizer's member row where it has no email or phone of its own, then empties the group's organizer
-- contact.
-- Up Migration

-- It runs with its owner's rights, so the web server can move ciphertext it cannot read. It acts within
-- one group only.
create or replace function cva_move_organizer_contact_to_member(
  p_participant_id uuid,
  p_initiative_id text
) returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
  update participants p
     set notify_email_enc = coalesce(p.notify_email_enc, oc.notify_email_enc),
         notify_email     = p.notify_email or (oc.notify_email and oc.notify_email_enc is not null),
         notify_phone_enc = coalesce(p.notify_phone_enc, oc.notify_phone_enc),
         notify_phone     = p.notify_phone or (oc.notify_phone and oc.notify_phone_enc is not null),
         notify_lang      = coalesce(p.notify_lang, oc.notify_lang)
    from organizer_contacts oc
   where p.id = p_participant_id
     and p.initiative_id = p_initiative_id
     and oc.initiative_id = p_initiative_id;

  update organizer_contacts
     set notify_email = false,
         notify_email_enc = null,
         notify_phone = false,
         notify_phone_enc = null,
         notify_lang = null
   where initiative_id = p_initiative_id;
$$;

-- Only the web server's role is granted the right to run it.
revoke all on function cva_move_organizer_contact_to_member(uuid, text) from public;
grant execute on function cva_move_organizer_contact_to_member(uuid, text) to cva_api;

drop function if exists cva_carry_organizer_contact_to_member(uuid, text);

-- Down Migration

create or replace function cva_carry_organizer_contact_to_member(
  p_participant_id uuid,
  p_initiative_id text
) returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
  update participants p
     set notify_email_enc = oc.notify_email_enc,
         notify_email = true,
         notify_lang = coalesce(p.notify_lang, oc.notify_lang)
    from organizer_contacts oc
   where p.id = p_participant_id
     and p.initiative_id = p_initiative_id
     and oc.initiative_id = p_initiative_id
     and oc.notify_email
     and oc.notify_email_enc is not null
     and p.notify_email_enc is null;
$$;

revoke all on function cva_carry_organizer_contact_to_member(uuid, text) from public;
grant execute on function cva_carry_organizer_contact_to_member(uuid, text) to cva_api;

drop function if exists cva_move_organizer_contact_to_member(uuid, text);
