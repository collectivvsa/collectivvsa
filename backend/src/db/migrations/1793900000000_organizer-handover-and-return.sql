-- Adds two ways the organizer seat can move: a direct handover from the sitting organizer to an accepted
-- co-organizer, and a former organizer's request to come back as a member with their old key.
-- Up Migration

-- One row per handover offer: who offers, to whom, whether the outgoing organizer stays a co-organizer,
-- its status and expiry. The outgoing organizer's new member password is held as an argon2 hash, only
-- while the offer is open.
create table organizer_handover_offers (
  id                  uuid primary key default gen_random_uuid(),
  initiative_id       text not null references initiatives(id) on delete cascade,
  from_credential_id  uuid not null references organizer_credentials(id) on delete cascade,
  from_participant_id uuid not null references participants(id) on delete cascade,
  to_participant_id   uuid not null references participants(id) on delete cascade,
  stay_co_organizer   boolean not null default false,
  outgoing_password_hash text,
  status              text not null default 'offered'
    check (status in ('offered', 'withdrawn', 'declined', 'accepted', 'expired')),
  created_at          timestamptz not null default now(),
  expires_at          timestamptz not null,
  decided_at          timestamptz,
  reclaimed_at        timestamptz,
  constraint organizer_handover_offers_secret_only_while_open
    check (status = 'offered' or outgoing_password_hash is null),
  constraint organizer_handover_offers_not_to_self
    check (from_participant_id <> to_participant_id)
);

-- At most one open offer per group.
create unique index organizer_handover_offers_live_uniq
  on organizer_handover_offers (initiative_id)
  where status = 'offered';

create index organizer_handover_offers_initiative_idx
  on organizer_handover_offers (initiative_id, created_at);

-- Only the web server may read, add or change offers. The operator console gets no access.
grant select, insert, update on organizer_handover_offers to cva_api;

-- One row per return request from a former organizer: how they prove who they are (work sign-in, a link to
-- their personal email, or the key alone), its status and the wait before it can complete.
create table organizer_returns (
  id                 uuid primary key default gen_random_uuid(),
  initiative_id      text not null references initiatives(id) on delete cascade,
  participant_id     uuid not null references participants(id) on delete cascade,
  credential_id      uuid not null references organizer_credentials(id) on delete cascade,
  method             text not null check (method in ('work', 'contact', 'key')),
  status             text not null
    check (status in ('awaiting_proof', 'pending', 'completed', 'stopped', 'proof_failed', 'superseded')),
  -- The member password they chose, as an argon2 hash, and the email link's secrets. All are cleared once
  -- the request is decided.
  pending_password_hash text,
  set_username       boolean not null default false,
  link_selector      text,
  link_verifier_hash text,
  link_token         text,
  proof_expires_at   timestamptz,
  eligible_at        timestamptz,
  stopped_by_participant_id uuid references participants(id) on delete set null,
  created_at         timestamptz not null default now(),
  decided_at         timestamptz,
  constraint organizer_returns_secrets_only_while_live
    check (status in ('awaiting_proof', 'pending') or (pending_password_hash is null and link_token is null
           and link_selector is null and link_verifier_hash is null)),
  constraint organizer_returns_pending_has_deadline
    check (status <> 'pending' or eligible_at is not null)
);

-- At most one live request per member.
create unique index organizer_returns_live_uniq
  on organizer_returns (participant_id)
  where status in ('awaiting_proof', 'pending');

create unique index organizer_returns_link_selector_uniq
  on organizer_returns (link_selector)
  where link_selector is not null;

create index organizer_returns_initiative_idx on organizer_returns (initiative_id, created_at);
create index organizer_returns_credential_idx on organizer_returns (credential_id);

-- Only the web server may read, add or change return requests. The operator console and the notification
-- sender get no access to the table.
grant select, insert, update on organizer_returns to cva_api;

-- Gives the notification sender what it needs to email about a live return request: the encrypted address,
-- its key reference and, for an email proof, the link token. Nothing that names the member, and nothing
-- while the group is closing.
create or replace function organizer_return_delivery(p_return_id uuid)
returns table (purpose text, link_token text, notify_email_enc bytea, contact_dek_ref text)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  return query
    select case when r.status = 'awaiting_proof' then 'link' else 'notice' end,
           case when r.status = 'awaiting_proof' then r.link_token else null end,
           p.notify_email_enc,
           i.contact_dek_ref
      from public.organizer_returns r
      join public.participants p on p.id = r.participant_id
      join public.initiatives i on i.id = r.initiative_id
     where r.id = p_return_id
       and p.notify_email
       and p.notify_email_enc is not null
       and i.status <> 'closing'
       and (
         (r.status = 'awaiting_proof' and r.method = 'contact' and r.proof_expires_at > now()
            and r.link_token is not null)
         or (r.status = 'pending' and r.method in ('work', 'key'))
       );
end;
$$;

-- Only the notification sender may call it.
revoke all on function organizer_return_delivery(uuid) from public;
grant execute on function organizer_return_delivery(uuid) to cva_notification_worker;

-- Down Migration

drop function if exists organizer_return_delivery(uuid);
drop table if exists organizer_returns;
drop table if exists organizer_handover_offers;
