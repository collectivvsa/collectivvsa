-- Up Migration

alter table initiatives drop constraint if exists initiatives_status_check;
alter table initiatives add constraint initiatives_status_check
  check (status in ('gathering', 'strike_scheduled', 'closing'));

grant update (status) on initiatives to cva_close_worker;

-- Down Migration

revoke update (status) on initiatives from cva_close_worker;

do $$
begin
  if exists (select 1 from initiatives where status = 'closing') then
    raise exception 'Cannot roll back add-initiative-closing-status: % initiative(s) are mid-close (status=closing) and being crypto-shredded. Let the close worker finish them before rolling back.',
      (select count(*) from initiatives where status = 'closing');
  end if;
end $$;

alter table initiatives drop constraint if exists initiatives_status_check;
alter table initiatives add constraint initiatives_status_check
  check (status in ('gathering', 'strike_scheduled'));
