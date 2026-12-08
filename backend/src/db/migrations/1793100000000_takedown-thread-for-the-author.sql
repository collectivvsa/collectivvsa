-- Adds takedown threads: a support conversation where the author of a withheld post hears about the case,
-- kept apart from their own support thread.
-- Up Migration

-- The case a takedown thread is about, named by the reference shared by every report of the withheld post.
-- The thread is deleted when its group closes.
alter table support_conversations
  add column takedown_post_ref uuid;

comment on column support_conversations.takedown_post_ref is
  'The report GROUP (reports.post_ref) this takedown notice is about. No FK: post_ref is not unique.';

-- A conversation is a member's own thread, a report thread or a takedown thread. A takedown thread must
-- name its case, and no other kind may.
alter table support_conversations drop constraint support_conversations_kind_check;
alter table support_conversations
  add constraint support_conversations_kind_check check (kind in ('member', 'report', 'takedown'));

alter table support_conversations
  add constraint support_conversations_takedown_ref_ck
  check ((kind = 'takedown') = (takedown_post_ref is not null));

-- At most one takedown thread per case.
create unique index support_conversations_takedown_uniq
  on support_conversations (takedown_post_ref)
  where takedown_post_ref is not null;

-- Down Migration

drop index if exists support_conversations_takedown_uniq;
alter table support_conversations drop constraint if exists support_conversations_takedown_ref_ck;
delete from support_conversations where kind = 'takedown';
alter table support_conversations drop constraint support_conversations_kind_check;
alter table support_conversations
  add constraint support_conversations_kind_check check (kind in ('member', 'report'));
alter table support_conversations drop column if exists takedown_post_ref;
