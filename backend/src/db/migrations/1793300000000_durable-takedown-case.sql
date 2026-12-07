-- Up Migration

create table withheld_cases (
  post_ref          uuid primary key,
  initiative_id     text not null references initiatives(id) on delete cascade,
  post_id           uuid references posts(id) on delete set null,
  withheld_at       timestamptz not null default now(),
  counter_notice_at timestamptz,
  restored_at       timestamptz
);

create index withheld_cases_initiative_idx on withheld_cases (initiative_id);

grant select, insert, update on withheld_cases to cva_api;

insert into withheld_cases (post_ref, initiative_id, post_id, withheld_at, counter_notice_at)
select distinct on (r.post_ref)
       r.post_ref, p.initiative_id, p.id, p.withheld_at, p.withheld_counter_notice_at
  from posts p
  join reports r on r.post_id = p.id
 where p.withheld_at is not null
 order by r.post_ref, r.created_at
on conflict (post_ref) do nothing;

alter table reports add column author_identified boolean not null default false;

update reports set author_identified = true where author_participant_id is not null;

-- Down Migration

alter table reports drop column if exists author_identified;
drop index if exists withheld_cases_initiative_idx;
revoke select, insert, update on withheld_cases from cva_api;
drop table if exists withheld_cases;
