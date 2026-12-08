-- Lets several members' apps answer one newcomer's request for the group key, each once, so one member's
-- refusal or bad answer does not close it. The request stays open until the newcomer's app keeps a copy.
-- Up Migration

-- One answer per member's app per request: it handed the key over, or the words did not match. The
-- answering member is kept only to stop a second answer, and is cleared if they leave.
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

-- The copies an answer hands over, one per epoch, each in the tagged hand-over form. Deleted with the
-- answer.
create table group_key_hand_overs (
  answer_id uuid not null references group_key_answers(id) on delete cascade,
  initiative_id text not null,
  epoch integer not null,
  sealed_key text not null check (sealed_key ~ '^v2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$'),
  primary key (answer_id, epoch),
  foreign key (initiative_id, epoch) references group_key_epochs (initiative_id, epoch) on delete cascade
);

-- Stored grants are members' own copies only, and a request is either waiting or granted.
alter table group_key_grants drop constraint group_key_grants_sealed_key_check;
alter table group_key_grants add constraint group_key_grants_sealed_key_check
  check (sealed_key ~ '^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');

alter table group_key_requests drop constraint group_key_requests_status_check;
alter table group_key_requests add constraint group_key_requests_status_check check (status in ('waiting', 'granted'));

-- Only the web server may read, add and delete answers and hand-overs. It cannot change them.
grant select, insert, delete on group_key_answers to cva_api;
grant select, insert, delete on group_key_hand_overs to cva_api;

-- When a member's public key changes, deletes their copies of the group key and their requests made for
-- any other public key, since only that key could open them.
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
