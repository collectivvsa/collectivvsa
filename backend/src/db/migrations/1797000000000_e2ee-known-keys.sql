-- Stores each member app's memory of which key each handle first wrote with, so a changed key can be
-- shown. One value sealed to the member's own key, which the server cannot open.
-- Up Migration

-- One row per member, under the public key on their record, of at most 400,000 characters.
create table member_known_keys (
  initiative_id text not null references initiatives(id) on delete cascade,
  participant_id uuid not null references participants(id) on delete cascade,
  public_key text not null,
  locked text not null check (locked ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' and length(locked) <= 400000),
  updated_at timestamptz not null default now(),
  primary key (initiative_id, participant_id)
);

-- Only the web server may read and write it.
grant select, insert, update, delete on member_known_keys to cva_api;

-- When a member's public key changes, deletes a memory sealed to any other key.
create function cva_known_keys_follow_public_key() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  delete from public.member_known_keys where participant_id = new.id and public_key is distinct from new.public_key;
  return null;
end;
$$;

create trigger known_keys_follow_public_key
  after update of public_key on participants
  for each row when (old.public_key is distinct from new.public_key)
  execute function cva_known_keys_follow_public_key();

-- Down Migration

drop trigger if exists known_keys_follow_public_key on participants;
drop function if exists cva_known_keys_follow_public_key();
drop table if exists member_known_keys;
