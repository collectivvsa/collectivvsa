-- Creates the database roles of the web server (cva_api) and the notification sender
-- (cva_notification_worker), and grants each one only what it needs.
-- Up Migration

-- Creates a login role with a fixed development password only when the database setting
-- cva.allow_dev_role_bootstrap is on. Otherwise a missing role stops the migration. An existing role is
-- left as is.
create or replace function cva_create_dev_role_or_raise(role_name text, dev_password text) returns void as $$
begin
  if exists (select from pg_roles where rolname = role_name) then
    return;
  end if;
  if current_setting('cva.allow_dev_role_bootstrap', true) = 'on' then
    execute format('create role %I login password %L', role_name, dev_password);
  else
    raise exception 'Database role "%" is missing. Provision the app DB roles out-of-band with strong, secrets-managed passwords before running migrations in production (see docs/infra-provisioning-runbook.md); this migration refuses to create a role with a repository-known password. Dev/test set cva.allow_dev_role_bootstrap=on to bootstrap dev roles.', role_name;
  end if;
end;
$$ language plpgsql;

select cva_create_dev_role_or_raise('cva_api', 'cva_api_dev_password');
select cva_create_dev_role_or_raise('cva_notification_worker', 'cva_notification_worker_dev_password');

-- Both roles may connect to the database and use the public schema and its sequences.
do $$
begin
  execute format('grant connect on database %I to cva_api, cva_notification_worker', current_database());
end
$$;

grant usage on schema public to cva_api, cva_notification_worker;
grant usage, select on all sequences in schema public to cva_api, cva_notification_worker;

-- The web server may read and write groups, organizer keys, sessions, posts and poll answers. On members
-- it may write every column but read all except the encrypted contact (notify_value_enc).
grant select, insert, update, delete on
  initiatives, organizer_credentials, refresh_tokens, posts, poll_responses
  to cva_api;
grant select (
    id, initiative_id, username, username_lower, password_hash, identity_digest,
    identity_method, notify_method, joined_at, checked_in_at
  ), insert, update, delete
  on participants to cva_api;

-- The web server may create and read keys in the development key table, but not change or delete them.
grant select, insert on dev_key_manager_deks to cva_api;

-- The notification sender may only read members (including their encrypted contact), groups and the key
-- table.
grant select on participants, initiatives, dev_key_manager_deks to cva_notification_worker;

-- Down Migration

revoke all privileges on all tables in schema public from cva_api, cva_notification_worker;
revoke all privileges on all sequences in schema public from cva_api, cva_notification_worker;
revoke usage on schema public from cva_api, cva_notification_worker;
do $$
begin
  execute format('revoke all privileges on database %I from cva_api, cva_notification_worker', current_database());
end
$$;
drop role if exists cva_api;
drop role if exists cva_notification_worker;
drop function if exists cva_create_dev_role_or_raise(text, text);
