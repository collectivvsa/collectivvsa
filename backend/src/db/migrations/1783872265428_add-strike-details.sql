-- Up Migration

alter table initiatives add column strike_details text;

-- Down Migration

alter table initiatives drop column strike_details;
