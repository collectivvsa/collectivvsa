-- Replaces the plain text of post messages and poll questions with ciphertext under the group's content
-- key (content_enc, question_enc).
-- Up Migration
alter table posts add column content_enc bytea;
alter table posts add column question_enc bytea;
alter table posts drop column content;
alter table posts drop column question;

-- Down Migration
alter table posts add column content text;
alter table posts add column question text;
alter table posts drop column content_enc;
alter table posts drop column question_enc;
