-- Adds the support chat between members and the operator. Which member and group a thread belongs to is
-- kept in a table the operator console cannot read.
-- Up Migration

-- One row per support thread: its handle, its group, and the member who owns it (null for the organizer's
-- thread). A thread is deleted with its member or its group.
create table support_conversations (
  handle                uuid primary key default gen_random_uuid(),
  initiative_id         text not null references initiatives(id) on delete cascade,
  author_participant_id uuid references participants(id) on delete cascade,
  owner_role            text not null check (owner_role in ('participant', 'organizer')),
  created_at            timestamptz not null default now()
);

create unique index support_conversations_participant_uniq
  on support_conversations (author_participant_id)
  where author_participant_id is not null;
create unique index support_conversations_organizer_uniq
  on support_conversations (initiative_id)
  where owner_role = 'organizer';

-- One row per message in a thread, from the member or the operator, found by the thread's handle.
create table support_messages (
  id          uuid primary key default gen_random_uuid(),
  handle      uuid not null references support_conversations(handle) on delete cascade,
  sender_role text not null check (sender_role in ('member', 'admin')),
  body        text not null,
  created_at  timestamptz not null default now()
);
create index support_messages_handle_created_idx on support_messages (handle, created_at);

-- The web server may read and write threads and messages.
grant select, insert, update, delete on support_conversations to cva_api;
grant select, insert, update, delete on support_messages to cva_api;

-- The operator console may read and add messages, found only by thread handle. It has no access to the
-- threads table, which links a handle to a member and a group.
grant select (handle, sender_role, body, created_at) on support_messages to cva_admin;
grant insert on support_messages to cva_admin;

-- Down Migration

revoke all privileges on support_messages from cva_admin;
revoke all privileges on support_messages from cva_api;
revoke all privileges on support_conversations from cva_api;
drop table if exists support_messages;
drop table if exists support_conversations;
