-- Up Migration

alter table initiatives add column description_sealed boolean not null default false;

-- Down Migration

alter table initiatives drop column if exists description_sealed;
