-- Lets a report name the member who filed it, and a Contact-us conversation the member it belongs to, by a
-- keyed fingerprint instead of the member id. Rows from before keep the id until a one-time conversion.

-- Up Migration

-- Reports: the filer's fingerprint, at most one form per report, and one report per filer and post group.
alter table reports add column reporter_link text;
alter table reports add constraint reports_one_reporter check (reporter_participant_id is null or reporter_link is null);
create unique index reports_link_uniq on reports (post_ref, reporter_link) where reporter_link is not null;

-- Contact-us conversations: the member's fingerprint, at most one form, and one standing conversation each.
alter table support_conversations add column author_link text;
alter table support_conversations add constraint support_conversations_one_author check (author_participant_id is null or author_link is null);
create unique index support_conversations_link_member_uniq on support_conversations (author_link) where kind = 'member' and author_link is not null;

-- Down Migration

delete from support_conversations where author_link is not null;
drop index support_conversations_link_member_uniq;
alter table support_conversations drop constraint support_conversations_one_author;
alter table support_conversations drop column author_link;
delete from reports where reporter_link is not null;
drop index reports_link_uniq;
alter table reports drop constraint reports_one_reporter;
alter table reports drop column reporter_link;
