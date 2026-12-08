-- Adds who may read a document: every member, or only the organizing team and the members it verified in
-- person. A plain value, set when the document is created.
-- Up Migration

alter table documents add column audience text not null default 'all' check (audience in ('all', 'verified'));

-- Down Migration

delete from documents where audience = 'verified';
alter table documents drop column audience;
