-- Replaces the reporter's note and the operator's note on a report with ciphertext under the group's
-- content key (note_enc, admin_note_enc).
-- Up Migration
alter table reports add column note_enc bytea;
alter table reports add column admin_note_enc bytea;
alter table reports drop column note;
alter table reports drop column admin_note;

-- The operator console may only read the two ciphertexts. Writing the operator note is left to the web
-- server.
grant select (note_enc, admin_note_enc) on reports to cva_admin;

-- Down Migration
alter table reports add column note text;
alter table reports add column admin_note text;
grant select (note) on reports to cva_admin;
grant select (admin_note) on reports to cva_admin;
grant update (admin_note) on reports to cva_admin;
alter table reports drop column note_enc;
alter table reports drop column admin_note_enc;
