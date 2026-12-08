-- Keeps legal holds per legal case: one row per group and case, with when it was placed, its review date
-- and its renewals, so each case's hold can be released on its own. The group keeps its legal_hold flag.
-- Up Migration
create table legal_holds (
  initiative_id text not null references initiatives(id) on delete cascade,
  case_ref      text not null,
  placed_at     timestamptz not null,
  expires_at    timestamptz,
  renewals      integer not null default 0,
  primary key (initiative_id, case_ref)
);
create index legal_holds_initiative_idx on legal_holds (initiative_id);
create index legal_holds_expires_idx on legal_holds (expires_at);

-- The closing process may read only a hold's review date, to count overdue holds, not its case reference.
grant select (expires_at) on legal_holds to cva_close_worker;

-- Moves each held group's existing hold into the new table, under its latest case reference in the
-- legal-request log.
insert into legal_holds (initiative_id, case_ref, placed_at, expires_at, renewals)
select i.id,
       coalesce((select l.case_ref from lawful_access_log l
                 where l.initiative_id = i.id and l.action in ('freeze', 'renew')
                 order by l.seq desc limit 1), 'MIGRATED-UNKNOWN'),
       coalesce(i.legal_hold_placed_at, now()),
       i.legal_hold_expires_at,
       coalesce(i.legal_hold_renewals, 0)
from initiatives i
where i.legal_hold = true
on conflict (initiative_id, case_ref) do nothing;

alter table initiatives drop column legal_hold_placed_at;
alter table initiatives drop column legal_hold_expires_at;
alter table initiatives drop column legal_hold_renewals;

-- Down Migration
do $$
declare
  n integer;
begin
  select count(*) into n from (select 1 from legal_holds group by initiative_id having count(*) > 1) x;
  if n > 0 then
    raise exception 'Cannot roll back legal-holds-per-case: % initiative(s) have MULTIPLE active legal holds, which the single-bit model cannot represent without losing a case''s preservation. Reconcile (release all but one case per initiative, with dual control) before rolling back.', n;
  end if;
end $$;

alter table initiatives add column legal_hold_placed_at  timestamptz;
alter table initiatives add column legal_hold_expires_at timestamptz;
alter table initiatives add column legal_hold_renewals   integer not null default 0;

update initiatives i set
  legal_hold_placed_at  = h.placed_at,
  legal_hold_expires_at = h.expires_at,
  legal_hold_renewals   = h.renewals
from (
  select distinct on (initiative_id) initiative_id, placed_at, expires_at, renewals
  from legal_holds
  order by initiative_id, expires_at asc nulls last
) h
where i.id = h.initiative_id;

drop table legal_holds;
