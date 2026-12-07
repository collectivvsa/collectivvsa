-- Up Migration

alter table posts add column audience text not null default 'all'
  check (audience in ('all', 'leads'));

create index posts_initiative_audience_created_at_idx
  on posts (initiative_id, audience, created_at desc);

-- Down Migration

drop index posts_initiative_audience_created_at_idx;
alter table posts drop column audience;
