-- Gives each organizer a member row, so the rule that a group holds each identity fingerprint only once
-- also applies to organizers.
-- Up Migration

-- A member row may lack a password or an identity fingerprint only when it belongs to the organizer.
alter table participants alter column password_hash drop not null;
alter table participants alter column identity_digest drop not null;
alter table participants add column is_organizer boolean not null default false;
alter table participants add constraint participants_member_requires_login
  check (is_organizer or password_hash is not null);
alter table participants add constraint participants_member_requires_identity
  check (is_organizer or identity_digest is not null);

-- Links each organizer login key to the organizer's member row. Deleting the member row deletes the key.
alter table organizer_credentials add column participant_id uuid;

-- Creates a member row, with no username, password or fingerprint, for each existing organizer.
do $$
declare
  v_cred   record;
  v_handle text;
  v_pid    uuid;
begin
  for v_cred in select id, initiative_id from organizer_credentials where participant_id is null loop
    loop
      select string_agg(substr('23456789abcdefghjkmnpqrstuvwxyz', 1 + floor(random() * 31)::int, 1), '')
        into v_handle
        from generate_series(1, 8);
      exit when not exists (
        select 1 from participants p where p.initiative_id = v_cred.initiative_id and p.handle = v_handle
      );
    end loop;
    insert into participants (initiative_id, handle, is_organizer)
      values (v_cred.initiative_id, v_handle, true)
      returning id into v_pid;
    update organizer_credentials set participant_id = v_pid where id = v_cred.id;
  end loop;
end $$;

alter table organizer_credentials alter column participant_id set not null;
alter table organizer_credentials add constraint organizer_credentials_participant_id_fkey
  foreign key (participant_id) references participants(id) on delete cascade;
alter table organizer_credentials add constraint organizer_credentials_participant_id_key unique (participant_id);

-- Grants the web server read access to is_organizer.
grant select (is_organizer) on participants to cva_api;

-- Down Migration

revoke select (is_organizer) on participants from cva_api;
alter table organizer_credentials drop constraint organizer_credentials_participant_id_key;
alter table organizer_credentials drop constraint organizer_credentials_participant_id_fkey;
delete from participants where is_organizer;
alter table organizer_credentials drop column participant_id;
alter table participants drop constraint participants_member_requires_identity;
alter table participants drop constraint participants_member_requires_login;
alter table participants drop column is_organizer;
delete from participants where password_hash is null or identity_digest is null;
alter table participants alter column identity_digest set not null;
alter table participants alter column password_hash set not null;
