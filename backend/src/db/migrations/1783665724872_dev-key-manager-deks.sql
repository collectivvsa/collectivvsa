-- Creates the key table of the development key manager: one row per group key, holding the raw key bytes
-- until the key is destroyed. Production keys are held in a secret store outside the database.
-- Up Migration

create table dev_key_manager_deks (
  id           text primary key,
  dek          bytea,
  created_at   timestamptz not null default now(),
  destroyed_at timestamptz
);

-- Down Migration

drop table dev_key_manager_deks;
