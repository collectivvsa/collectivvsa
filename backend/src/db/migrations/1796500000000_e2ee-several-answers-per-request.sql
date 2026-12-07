-- Up Migration

create table group_key_answers (
  id uuid primary key default gen_random_uuid(),
  initiative_id text not null references initiatives(id) on delete cascade,
  request_id uuid not null references group_key_requests(id) on delete cascade,
  answered_by_participant_id uuid references participants(id) on delete set null,
  decision text not null check (decision in ('grant', 'refuse')),
  answered_at timestamptz not null default now(),
  constraint group_key_answers_one_each unique (request_id, answered_by_participant_id)
);
create index group_key_answers_answered_by_idx on group_key_answers (answered_by_participant_id);

create table group_key_hand_overs (
  answer_id uuid not null references group_key_answers(id) on delete cascade,
  initiative_id text not null,
  epoch integer not null,
  sealed_key text not null check (sealed_key ~ '^v2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$'),
  primary key (answer_id, epoch),
  foreign key (initiative_id, epoch) references group_key_epochs (initiative_id, epoch) on delete cascade
);

alter table group_key_grants drop constraint group_key_grants_sealed_key_check;
alter table group_key_grants add constraint group_key_grants_sealed_key_check
  check (sealed_key ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');

alter table group_key_requests drop constraint group_key_requests_status_check;
alter table group_key_requests add constraint group_key_requests_status_check check (status in ('waiting', 'granted'));

grant select, insert, delete on group_key_answers to cva_api;
grant select, insert, delete on group_key_hand_overs to cva_api;

create function cva_group_keys_follow_public_key() returns trigger
language plpgsql
set search_path = public
as $$
begin
  delete from group_key_grants where participant_id = new.id and public_key is distinct from new.public_key;
  delete from group_key_requests where participant_id = new.id and public_key is distinct from new.public_key;
  return null;
end;
$$;

create trigger group_keys_follow_public_key
  after update of public_key on participants
  for each row when (old.public_key is distinct from new.public_key)
  execute function cva_group_keys_follow_public_key();

-- Down Migration

drop trigger if exists group_keys_follow_public_key on participants;
drop function if exists cva_group_keys_follow_public_key();

alter table group_key_requests drop constraint group_key_requests_status_check;
alter table group_key_requests add constraint group_key_requests_status_check
  check (status in ('waiting', 'granted', 'refused'));
alter table group_key_grants drop constraint group_key_grants_sealed_key_check;
alter table group_key_grants add constraint group_key_grants_sealed_key_check check (
  sealed_key ~ '^v2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$'
  or sealed_key ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
);
drop table group_key_hand_overs;
drop table group_key_answers;
