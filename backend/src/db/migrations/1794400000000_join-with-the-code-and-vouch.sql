-- Up Migration

alter table participants add column confirmed boolean not null default true;
alter table participants alter column confirmed set default false;

grant select (confirmed), insert (confirmed), update (confirmed) on participants to cva_api;

create table vouch_keys (
  initiative_id text not null references initiatives (id) on delete cascade,
  epoch integer not null,
  purpose text not null check (purpose in ('vouch', 'join_pass')),
  public_key bytea not null,
  private_key_enc bytea not null,
  created_at timestamptz not null default now(),
  primary key (initiative_id, epoch, purpose)
);

create table vouch_spent (
  initiative_id text not null references initiatives (id) on delete cascade,
  epoch integer not null,
  token_hash text not null,
  primary key (initiative_id, token_hash)
);

create table join_pass_spent (
  initiative_id text not null references initiatives (id) on delete cascade,
  epoch integer not null,
  pass_hash text not null,
  primary key (initiative_id, pass_hash)
);

create table confirmed_identities (
  initiative_id text not null references initiatives (id) on delete cascade,
  digest text not null,
  primary key (initiative_id, digest)
);

create table vouch_lead_weekly (
  initiative_id text not null references initiatives (id) on delete cascade,
  participant_id uuid not null references participants (id) on delete cascade,
  week integer not null,
  count integer not null default 0 check (count >= 0),
  primary key (participant_id, week)
);
create index vouch_lead_weekly_initiative_idx on vouch_lead_weekly (initiative_id, week);

grant select, insert on vouch_keys to cva_api;
grant select, insert on vouch_spent to cva_api;
grant select, insert on join_pass_spent to cva_api;
grant select, insert on confirmed_identities to cva_api;
grant select, insert, update on vouch_lead_weekly to cva_api;

grant select (initiative_id, epoch), delete on vouch_keys to cva_close_worker;
grant select (initiative_id, epoch), delete on vouch_spent to cva_close_worker;
grant select (initiative_id, epoch), delete on join_pass_spent to cva_close_worker;
grant select (initiative_id, week), delete on vouch_lead_weekly to cva_close_worker;

create trigger cva_hold_guard before insert or delete or update on vouch_keys
  for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before insert or delete or update on vouch_spent
  for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before insert or delete or update on join_pass_spent
  for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before insert or delete or update on confirmed_identities
  for each row execute function cva_reject_write_under_legal_hold();
create trigger cva_hold_guard before insert or delete or update on vouch_lead_weekly
  for each row execute function cva_reject_write_under_legal_hold();

-- Down Migration

drop table vouch_lead_weekly;
drop table confirmed_identities;
drop table join_pass_spent;
drop table vouch_spent;
drop table vouch_keys;

revoke select (confirmed), insert (confirmed), update (confirmed) on participants from cva_api;
alter table participants drop column confirmed;
