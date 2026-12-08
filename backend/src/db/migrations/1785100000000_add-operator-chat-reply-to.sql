-- Adds a reply link between operator chat messages.
-- Up Migration

alter table operator_chat_messages
  add column reply_to_message_id uuid references operator_chat_messages(id) on delete set null;

create index operator_chat_messages_reply_to_idx
  on operator_chat_messages (reply_to_message_id);

-- Down Migration

drop index if exists operator_chat_messages_reply_to_idx;
alter table operator_chat_messages drop column reply_to_message_id;
