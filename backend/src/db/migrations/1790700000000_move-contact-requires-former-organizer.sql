-- Makes the contact-move function check that the named member is a former organizer before it moves or
-- clears anything, and fixes the search path of the legal-request log's reject function.
-- Up Migration

-- Both statements act only when the named member of the group has former_organizer_at set.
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
     and p.former_organizer_at is not null
     and oc.initiative_id = p_initiative_id;

  update organizer_contacts
     set notify_email = false,
         notify_email_enc = null,
         notify_phone = false,
         notify_phone_enc = null,
         notify_lang = null
   where initiative_id = p_initiative_id
     and exists (
       select 1 from participants p
        where p.id = p_participant_id
          and p.initiative_id = p_initiative_id
          and p.former_organizer_at is not null
     );
$$;

-- The log's reject function, with a fixed search path. It rejects every update, delete and truncate of the
-- log.

create or replace function lawful_access_log_reject_mutation() returns trigger
  language plpgsql
  set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception 'lawful_access_log is an append-only tamper-evident audit log; % is not permitted', tg_op;
end;
$$;

-- Down Migration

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

create or replace function lawful_access_log_reject_mutation() returns trigger language plpgsql as $$
begin
  raise exception 'lawful_access_log is an append-only tamper-evident audit log; % is not permitted', tg_op;
end;
$$;
