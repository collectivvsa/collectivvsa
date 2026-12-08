-- Moves avatars to a new set of picture names, setting any old name to the new default.
-- Up Migration

update participants set avatar = 'cat-teacher-teal' where avatar not like '%-%-%';
update initiatives set organizer_avatar = 'cat-teacher-teal' where organizer_avatar not like '%-%-%';

alter table participants alter column avatar set default 'cat-teacher-teal';
alter table initiatives  alter column organizer_avatar set default 'cat-teacher-teal';

-- Down Migration

alter table participants alter column avatar set default 'cat';
alter table initiatives  alter column organizer_avatar set default 'cat';
