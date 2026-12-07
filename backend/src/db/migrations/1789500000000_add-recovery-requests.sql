-- Up Migration

create table recovery_requests (
  selector      text primary key,
  verifier_hash text not null,
  token         text not null,
  participant_id           uuid references participants(id) on delete cascade,
  organizer_credential_id  uuid references organizer_credentials(id) on delete cascade,
  initiative_id text not null references initiatives(id) on delete cascade,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  constraint recovery_requests_one_subject check (
    (participant_id is not null and organizer_credential_id is null)
    or (participant_id is null and organizer_credential_id is not null)
  )
);

create index recovery_requests_initiative_idx on recovery_requests (initiative_id, created_at);
create index recovery_requests_participant_idx on recovery_requests (participant_id);
create index recovery_requests_credential_idx on recovery_requests (organizer_credential_id);

grant select, insert, delete on recovery_requests to cva_api;

grant select (selector, token, participant_id, organizer_credential_id, initiative_id, created_at, expires_at)
  on recovery_requests to cva_notification_worker;

-- Down Migration

revoke select (selector, token, participant_id, organizer_credential_id, initiative_id, created_at, expires_at)
  on recovery_requests from cva_notification_worker;
revoke select, insert, delete on recovery_requests from cva_api;

drop table recovery_requests;
