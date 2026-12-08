-- Moves stored avatar names to a new set of colors, keeping the animal and occupation.
-- Up Migration

update participants set avatar =
  split_part(avatar, '-', 1) || '-' || split_part(avatar, '-', 2) || '-' ||
  case split_part(avatar, '-', 3)
    when 'charcoal' then 'blue'    when 'teal'  then 'cyan'
    when 'indigo'   then 'lemon'   when 'brick' then 'lime'
    when 'mustard'  then 'magenta' when 'sage'  then 'orange'
    when 'sand'     then 'red'     when 'rose'  then 'violet'
    else split_part(avatar, '-', 3)
  end
where split_part(avatar, '-', 3) in ('charcoal','teal','indigo','brick','mustard','sage','sand','rose');

update initiatives set organizer_avatar =
  split_part(organizer_avatar, '-', 1) || '-' || split_part(organizer_avatar, '-', 2) || '-' ||
  case split_part(organizer_avatar, '-', 3)
    when 'charcoal' then 'blue'    when 'teal'  then 'cyan'
    when 'indigo'   then 'lemon'   when 'brick' then 'lime'
    when 'mustard'  then 'magenta' when 'sage'  then 'orange'
    when 'sand'     then 'red'     when 'rose'  then 'violet'
    else split_part(organizer_avatar, '-', 3)
  end
where split_part(organizer_avatar, '-', 3) in ('charcoal','teal','indigo','brick','mustard','sage','sand','rose');

update participants set avatar = 'cat-teacher-blue'
  where split_part(avatar, '-', 3) not in ('blue','cyan','lemon','lime','magenta','orange','red','violet');
update initiatives set organizer_avatar = 'cat-teacher-blue'
  where split_part(organizer_avatar, '-', 3) not in ('blue','cyan','lemon','lime','magenta','orange','red','violet');

alter table participants alter column avatar           set default 'cat-teacher-blue';
alter table initiatives  alter column organizer_avatar set default 'cat-teacher-blue';

-- Down Migration

alter table participants alter column avatar           set default 'cat-teacher-teal';
alter table initiatives  alter column organizer_avatar set default 'cat-teacher-teal';
