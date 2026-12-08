-- A function the notification sender uses to find where to send a reset link a member or organizer asked
-- for. Given the request's one-time selector, it returns only the encrypted address and its key reference.
-- Up Migration
-- Runs with its owner's rights, so the sender needs no access to member ids. It answers only for an
-- unexpired request in a group that is not closing, and returns nothing that names the member.

create or replace function recovery_contact_for_selector(p_selector text)
returns table (notify_email_enc bytea, contact_dek_ref text)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  return query
    select coalesce(p.notify_email_enc, oc.notify_email_enc), i.contact_dek_ref
      from public.recovery_requests rr
      join public.initiatives i on i.id = rr.initiative_id
      left join public.participants p
        on p.id = rr.participant_id
       and p.notify_email
       and p.notify_email_enc is not null
      left join public.organizer_contacts oc
        on rr.organizer_credential_id is not null
       and oc.initiative_id = rr.initiative_id
       and oc.notify_email
       and oc.notify_email_enc is not null
     where rr.selector = p_selector
       and rr.expires_at > now()
       and i.status <> 'closing'
       and coalesce(p.notify_email_enc, oc.notify_email_enc) is not null;
end;
$$;

-- Only the notification sender may call it.
revoke all on function recovery_contact_for_selector(text) from public;
grant execute on function recovery_contact_for_selector(text) to cva_notification_worker;

comment on function recovery_contact_for_selector(text) is
  'Resolves ONE pending recovery request to the contact ciphertext it must be sent to. Keyed on the '
  'single-use selector so it cannot be used as a member-to-address oracle; the notification worker '
  'has no select on participants.id by design (migration 1786100000000).';

-- Down Migration
drop function if exists recovery_contact_for_selector(text);
