-- Creates the database role of the closing process (cva_close_worker). It may delete a group, and the
-- group's rows in the other tables are removed with it by cascading deletes.
-- Up Migration

-- The role is created only under the development bootstrap setting, as in the earlier role migration.
select cva_create_dev_role_or_raise('cva_close_worker', 'cva_close_worker_dev_password');

do $$
begin
  execute format('grant connect on database %I to cva_close_worker', current_database());
end
$$;

grant usage on schema public to cva_close_worker;

-- The closing process may read and delete groups, and may erase a key in the development key table without
-- being able to read the key bytes.
grant select, delete on initiatives to cva_close_worker;
grant select (id, destroyed_at), update (dek, destroyed_at) on dev_key_manager_deks to cva_close_worker;

-- Down Migration

revoke all privileges on all tables in schema public from cva_close_worker;
revoke all privileges on all sequences in schema public from cva_close_worker;
revoke usage on schema public from cva_close_worker;
do $$
begin
  execute format('revoke all privileges on database %I from cva_close_worker', current_database());
end
$$;
drop role if exists cva_close_worker;
