-- Adds a database function that copies a former organizer's encrypted email contact onto their member row,
-- so the web server can move the ciphertext without being able to read it.
-- Up Migration

-- It copies only within one group, only when the organizer chose email, and only into a member row with no
-- email contact of its own. It returns nothing.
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

-- Only the web server's role is granted the right to run it.
revoke all on function cva_carry_organizer_contact_to_member(uuid, text) from public;
grant execute on function cva_carry_organizer_contact_to_member(uuid, text) to cva_api;

-- Down Migration

drop function if exists cva_carry_organizer_contact_to_member(uuid, text);
