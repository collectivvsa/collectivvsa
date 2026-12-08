-- Adds a record of each copyright takedown case that lasts until its group closes, so the case stays open
-- after its reports are gone and its material stays hidden after the post is deleted.
-- Up Migration

-- One row per withheld post: its group, the post while it exists, when it was withheld, and when a
-- counter-notice was filed and access restored. Deleted when the group closes.
create table withheld_cases (
  post_ref          uuid primary key,
  initiative_id     text not null references initiatives(id) on delete cascade,
  post_id           uuid references posts(id) on delete set null,
  withheld_at       timestamptz not null default now(),
  counter_notice_at timestamptz,
  restored_at       timestamptz
);

create index withheld_cases_initiative_idx on withheld_cases (initiative_id);

-- Only the web server may read, add or change cases. The operator console gets no access here.
grant select, insert, update on withheld_cases to cva_api;

-- Creates a case for each withheld post that still has a report.
insert into withheld_cases (post_ref, initiative_id, post_id, withheld_at, counter_notice_at)
select distinct on (r.post_ref)
       r.post_ref, p.initiative_id, p.id, p.withheld_at, p.withheld_counter_notice_at
  from posts p
  join reports r on r.post_id = p.id
 where p.withheld_at is not null
 order by r.post_ref, r.created_at
on conflict (post_ref) do nothing;

-- Adds whether a report was ever tied to a named author, so a report whose author has left is not treated
-- as the current organizer's.
alter table reports add column author_identified boolean not null default false;

update reports set author_identified = true where author_participant_id is not null;

-- Down Migration

alter table reports drop column if exists author_identified;
drop index if exists withheld_cases_initiative_idx;
revoke select, insert, update on withheld_cases from cva_api;
drop table if exists withheld_cases;
