-- Up Migration

alter table recovery_requests
  add column auth_generation integer not null default 0;

update recovery_requests r
   set auth_generation = p.auth_generation
  from participants p
 where r.participant_id = p.id;

update recovery_requests r
   set auth_generation = oc.auth_generation
  from organizer_credentials oc
 where r.organizer_credential_id = oc.id;

-- Down Migration

alter table recovery_requests
  drop column auth_generation;
