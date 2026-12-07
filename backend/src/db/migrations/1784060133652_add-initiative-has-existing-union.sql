-- Up Migration

alter table initiatives add column has_existing_union boolean not null default false;

-- Down Migration

alter table initiatives drop column has_existing_union;
