-- Adds operator chat mentions, one row per operator named in a message, and the time each operator last
-- dismissed the note about them.
-- Up Migration

create table operator_chat_mentions (
  message_id uuid not null references operator_chat_messages(id) on delete cascade,
  admin_id   uuid not null references admin_accounts(id) on delete cascade,
  primary key (message_id, admin_id)
);
create index operator_chat_mentions_admin_idx on operator_chat_mentions (admin_id);

-- The operator console may read, add and delete mentions. The web server is given no access.
grant select, insert, delete on operator_chat_mentions to cva_admin;

alter table admin_accounts add column refs_chat_at timestamptz;

-- The operator console may read and set this time.
grant select (refs_chat_at) on admin_accounts to cva_admin;
grant update (refs_chat_at) on admin_accounts to cva_admin;

-- Down Migration

revoke select (refs_chat_at) on admin_accounts from cva_admin;
revoke update (refs_chat_at) on admin_accounts from cva_admin;

alter table admin_accounts drop column refs_chat_at;

drop table operator_chat_mentions;
