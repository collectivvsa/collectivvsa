-- Adds whether the group's description was sealed in the browser with the group key. The stored
-- description is also encrypted under the group's content key.
-- Up Migration

alter table initiatives add column description_sealed boolean not null default false;

-- Down Migration

alter table initiatives drop column if exists description_sealed;
