-- Up Migration
alter table support_conversations
  add column kind text not null default 'member' check (kind in ('member', 'report'));

alter table support_conversations
  add column report_handle uuid references reports(handle) on delete cascade;

alter table support_conversations
  add constraint support_conversations_report_handle_ck
  check ((kind = 'report') = (report_handle is not null));

drop index support_conversations_participant_uniq;
create unique index support_conversations_participant_uniq
  on support_conversations (author_participant_id)
  where author_participant_id is not null and kind = 'member';

drop index support_conversations_organizer_uniq;
create unique index support_conversations_organizer_uniq
  on support_conversations (initiative_id)
  where owner_role = 'organizer' and kind = 'member';

create unique index support_conversations_report_uniq
  on support_conversations (report_handle)
  where report_handle is not null;

create index support_conversations_report_owner_idx
  on support_conversations (author_participant_id, kind);

grant select (handle, kind) on support_conversations to cva_admin;

-- Down Migration
delete from support_messages
  where handle in (select handle from support_conversations where kind = 'report');
delete from support_conversations where kind = 'report';

drop index support_conversations_report_owner_idx;
drop index support_conversations_report_uniq;

drop index support_conversations_organizer_uniq;
create unique index support_conversations_organizer_uniq
  on support_conversations (initiative_id)
  where owner_role = 'organizer';

drop index support_conversations_participant_uniq;
create unique index support_conversations_participant_uniq
  on support_conversations (author_participant_id)
  where author_participant_id is not null;

revoke select (handle, kind) on support_conversations from cva_admin;

alter table support_conversations drop constraint support_conversations_report_handle_ck;
alter table support_conversations drop column report_handle;
alter table support_conversations drop column kind;
