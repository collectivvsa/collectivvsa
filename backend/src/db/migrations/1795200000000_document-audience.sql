-- Up Migration

alter table documents add column audience text not null default 'all' check (audience in ('all', 'verified'));

-- Down Migration

delete from documents where audience = 'verified';
alter table documents drop column audience;
