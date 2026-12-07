-- Up Migration

alter table participants add column handle text;

do $$
declare
  v_row    record;
  v_handle text;
begin
  for v_row in select id, initiative_id from participants where handle is null loop
    loop
      select string_agg(substr('23456789abcdefghjkmnpqrstuvwxyz', 1 + floor(random() * 31)::int, 1), '')
        into v_handle
        from generate_series(1, 8);
      exit when not exists (
        select 1 from participants p
         where p.initiative_id = v_row.initiative_id and p.handle = v_handle
      );
    end loop;
    update participants set handle = v_handle where id = v_row.id;
  end loop;
end $$;

alter table participants alter column handle set not null;
alter table participants add constraint participants_initiative_id_handle_key unique (initiative_id, handle);

grant select (handle) on participants to cva_api;

-- Down Migration

revoke select (handle) on participants from cva_api;
alter table participants drop constraint participants_initiative_id_handle_key;
alter table participants drop column handle;
