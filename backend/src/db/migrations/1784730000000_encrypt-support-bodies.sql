-- Replaces the text of support messages and of the operator's support notes with ciphertext under the
-- group's content key (body_enc, note_enc).
-- Up Migration
-- The operator console may read the message ciphertext but not add messages. Replies are written by the
-- web server.
alter table support_messages add column body_enc bytea;
alter table support_messages drop column body;
grant select (body_enc) on support_messages to cva_admin;
revoke insert on support_messages from cva_admin;

-- Takes away all of the operator console's access to support notes. The web server reads and writes them.
alter table support_notes add column note_enc bytea;
alter table support_notes drop column note;
revoke select, insert, update on support_notes from cva_admin;

-- Down Migration
alter table support_messages add column body text not null default '';
alter table support_messages alter column body drop default;
grant select (body) on support_messages to cva_admin;
grant insert on support_messages to cva_admin;
alter table support_messages drop column body_enc;
alter table support_notes add column note text not null default '';
grant select, insert, update on support_notes to cva_admin;
alter table support_notes drop column note_enc;
