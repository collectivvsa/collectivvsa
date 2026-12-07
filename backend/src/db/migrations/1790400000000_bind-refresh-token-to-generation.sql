-- Up Migration

alter table refresh_tokens
  add column auth_generation integer not null default 0;

update refresh_tokens rt
   set auth_generation = p.auth_generation
  from participants p
 where rt.subject_type = 'participant' and rt.subject_id = p.id;

update refresh_tokens rt
   set auth_generation = oc.auth_generation
  from organizer_credentials oc
 where rt.subject_type = 'organizer' and rt.subject_id = oc.id;

-- Down Migration

alter table refresh_tokens
  drop column auth_generation;
