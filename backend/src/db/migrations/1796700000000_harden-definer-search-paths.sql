-- Sets functions that run with their owner's rights to search the session's temporary schema last, and
-- names every table with its schema, so a caller's temporary table cannot stand in for a real one.
-- Up Migration

-- Marks the group's key due for renewal when member records are deleted.
create or replace function cva_group_key_renewal_after_leave() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.group_key_epochs e
     set renew_due_at = least(coalesce(e.renew_due_at, 'infinity'::timestamptz), greatest(now(), e.created_at + interval '1 day'))
    from (select distinct initiative_id from gone) g
   where e.initiative_id = g.initiative_id
     and e.epoch = (select max(m.epoch) from public.group_key_epochs m where m.initiative_id = g.initiative_id);
  return null;
end;
$$;

-- Deletes a member's group key copies and requests made for a public key other than their current one.
create or replace function cva_group_keys_follow_public_key() returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  delete from public.group_key_grants where participant_id = new.id and public_key is distinct from new.public_key;
  delete from public.group_key_requests where participant_id = new.id and public_key is distinct from new.public_key;
  return null;
end;
$$;

-- Moves the organizer seat's notification contact onto a former organizer's own member record, keeping any
-- address they already have, then empties the seat's contact. Acts only on a former organizer.
CREATE OR REPLACE FUNCTION public.cva_move_organizer_contact_to_member(p_participant_id uuid, p_initiative_id text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO pg_catalog, public, pg_temp
AS $function$
  update public.participants p
     set notify_email_enc = coalesce(p.notify_email_enc, oc.notify_email_enc),
         notify_email     = p.notify_email or (oc.notify_email and oc.notify_email_enc is not null),
         notify_phone_enc = coalesce(p.notify_phone_enc, oc.notify_phone_enc),
         notify_phone     = p.notify_phone or (oc.notify_phone and oc.notify_phone_enc is not null),
         notify_lang      = coalesce(p.notify_lang, oc.notify_lang)
    from public.organizer_contacts oc
   where p.id = p_participant_id
     and p.initiative_id = p_initiative_id
     and p.former_organizer_at is not null
     and oc.initiative_id = p_initiative_id;

  update public.organizer_contacts
     set notify_email = false,
         notify_email_enc = null,
         notify_phone = false,
         notify_phone_enc = null,
         notify_lang = null
   where initiative_id = p_initiative_id
     and exists (
       select 1 from public.participants p
        where p.id = p_participant_id
          and p.initiative_id = p_initiative_id
          and p.former_organizer_at is not null
     );
$function$;

-- Counts the different, unrevoked approvers with an unused, unexpired approval for one matter.
CREATE OR REPLACE FUNCTION public.count_distinct_approvals(p_action text, p_target text, p_case_ref text)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO pg_catalog, public, pg_temp
AS $function$
  select count(distinct ca.approver_id)::int
    from public.compliance_authorizations ca
    join public.compliance_approvers ap on ap.id = ca.approver_id
   where ca.action = p_action
     and ca.target = p_target
     and ca.case_ref = p_case_ref
     and ca.consumed_at is null
     and ca.expires_at > now()
     and ap.revoked_at is null;
$function$;

-- Down Migration

select 1;
