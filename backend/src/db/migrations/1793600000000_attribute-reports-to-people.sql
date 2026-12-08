-- Attributes each report to the person who filed it rather than to the organizer seat, and fills in the
-- filer on older organizer reports, so reports are found by person.
-- Up Migration

-- Gives each older organizer-filed report to whoever held the organizer seat when it was filed. A report
-- whose filer has left, or that would duplicate their own report of the same post, stays unattributed.
with tenure as (
  select distinct on (r.handle) r.handle, r.post_id, c.participant_id
    from reports r
    join organizer_credentials c
      on c.initiative_id = r.initiative_id
     and c.created_at <= r.created_at
     and (c.revoked_at is null or r.created_at < c.revoked_at)
   where r.reporter_role = 'organizer' and r.reporter_participant_id is null
   order by r.handle, c.created_at desc
)
update reports r
   set reporter_participant_id = t.participant_id
  from tenure t
 where r.handle = t.handle
   and not exists (
     select 1 from reports mine
      where mine.reporter_participant_id = t.participant_id
        and mine.post_id = t.post_id
   );

-- Each report thread belongs to the person who filed its report, or to nobody when that is unknown.
update support_conversations c
   set author_participant_id = r.reporter_participant_id
  from reports r
 where c.report_handle = r.handle
   and c.kind = 'report'
   and c.author_participant_id is distinct from r.reporter_participant_id;

do $$
declare
  n_left integer;
begin
  select count(*) into n_left
    from reports
   where reporter_role = 'organizer' and reporter_participant_id is null;
  raise notice 'organizer-filed reports left unattributed (filer has left the initiative): %', n_left;
end;
$$;

-- Removes the one-report-per-post limit on the organizer seat, leaving the limit of one per person.
drop index if exists reports_organizer_post_uniq;

-- The operator console may read a takedown case's reference and when it was withheld, and nothing else, so
-- its queue still lists a case whose reports are gone.
grant select (post_ref, withheld_at) on withheld_cases to cva_admin;

-- Down Migration

revoke select (post_ref, withheld_at) on withheld_cases from cva_admin;
create unique index if not exists reports_organizer_post_uniq
  on reports (post_id, initiative_id)
  where reporter_role = 'organizer';
