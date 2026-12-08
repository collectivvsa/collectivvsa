-- Adds the operators' own chat: one row per message between operators, linked to no group or member.
-- Up Migration

create table operator_chat_messages (
  id          uuid primary key default gen_random_uuid(),
  admin_id    uuid references admin_accounts(id) on delete set null,
  body        text not null,
  created_at  timestamptz not null default now()
);

create index operator_chat_messages_created_idx
  on operator_chat_messages (created_at desc, id desc);

-- The operator console may read and post messages.
grant select, insert on operator_chat_messages to cva_admin;

-- The web server may also read and post them.
grant select, insert on operator_chat_messages to cva_api;

-- Down Migration

revoke all privileges on operator_chat_messages from cva_admin;
revoke all privileges on operator_chat_messages from cva_api;
drop table if exists operator_chat_messages;
