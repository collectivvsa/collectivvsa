-- Up Migration

create table dev_key_manager_deks (
  id           text primary key,
  dek          bytea,
  created_at   timestamptz not null default now(),
  destroyed_at timestamptz
);

-- Down Migration

drop table dev_key_manager_deks;
