-- Adds bookmarks on operator chat messages: private ones owned by one operator, and shared ones owned by
-- none.
-- Up Migration

create table operator_chat_bookmarks (
  message_id     uuid        not null references operator_chat_messages(id) on delete cascade,
  scope          text        not null check (scope in ('private', 'shared')),
  owner_admin_id uuid        references admin_accounts(id) on delete cascade,
  name           text        not null,
  high_priority  boolean     not null default false,
  created_at     timestamptz not null default now(),
  constraint operator_chat_bookmarks_owner_shape check ((scope = 'private') = (owner_admin_id is not null))
);

create unique index operator_chat_bookmarks_private_uniq on operator_chat_bookmarks (message_id, owner_admin_id) where scope = 'private';
create unique index operator_chat_bookmarks_shared_uniq  on operator_chat_bookmarks (message_id) where scope = 'shared';
create index operator_chat_bookmarks_message_idx on operator_chat_bookmarks (message_id);

-- The operator console may read and write these bookmarks, and so may the web server.
grant select, insert, update, delete on operator_chat_bookmarks to cva_admin;
grant select, insert, update, delete on operator_chat_bookmarks to cva_api;

-- Down Migration

revoke all privileges on operator_chat_bookmarks from cva_admin;
revoke all privileges on operator_chat_bookmarks from cva_api;
drop table if exists operator_chat_bookmarks;
