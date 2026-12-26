-- Labor organizers: outside organizers who may one day answer members' questions in the app. Adds
-- their account role, a member's own conversation with them, and two chats: one among themselves and one
-- they share with the operators.
-- Up Migration

-- An account is an operator, an approver or a labor organizer.
alter table admin_accounts drop constraint admin_accounts_role_known;
alter table admin_accounts
  add constraint admin_accounts_role_known check (role in ('operator', 'approver', 'professional'));

-- A member's conversation with the labor organizers is its own kind, apart from their thread with
-- the operators, with at most one per member. It names its member by a keyed fingerprint, like the others.
alter table support_conversations drop constraint support_conversations_kind_check;
alter table support_conversations
  add constraint support_conversations_kind_check check (kind in ('member', 'report', 'takedown', 'professional'));
create unique index support_conversations_link_professional_uniq
  on support_conversations (author_link) where kind = 'professional' and author_link is not null;

-- Every message of the operators' chat now belongs to one of three rooms: the operators', the labor
-- organizers', and the one both share. Messages from before are the operators'.
alter table operator_chat_messages
  add column room text not null default 'operators' check (room in ('operators', 'professionals', 'shared'));
create index operator_chat_messages_room_idx on operator_chat_messages (room, created_at desc, id desc);

-- When each account last cleared the note about replies and mentions in the shared chat.
alter table admin_accounts add column refs_shared_chat_at timestamptz;
grant select (refs_shared_chat_at) on admin_accounts to cva_admin;
grant update (refs_shared_chat_at) on admin_accounts to cva_admin;

-- Down Migration

revoke select (refs_shared_chat_at) on admin_accounts from cva_admin;
revoke update (refs_shared_chat_at) on admin_accounts from cva_admin;
alter table admin_accounts drop column refs_shared_chat_at;

delete from operator_chat_messages where room <> 'operators';
drop index operator_chat_messages_room_idx;
alter table operator_chat_messages drop column room;

delete from support_messages where handle in (select handle from support_conversations where kind = 'professional');
delete from support_conversations where kind = 'professional';
drop index support_conversations_link_professional_uniq;
alter table support_conversations drop constraint support_conversations_kind_check;
alter table support_conversations
  add constraint support_conversations_kind_check check (kind in ('member', 'report', 'takedown'));

delete from admin_accounts where role = 'professional';
alter table admin_accounts drop constraint admin_accounts_role_known;
alter table admin_accounts
  add constraint admin_accounts_role_known check (role in ('operator', 'approver'));
