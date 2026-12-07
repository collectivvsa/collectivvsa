-- Up Migration

do $$
declare
  conv record;
  person uuid;
  mine uuid;
begin
  for conv in
    select handle, initiative_id, kind
      from support_conversations
     where owner_role = 'organizer' and author_participant_id is null
     order by initiative_id, handle
  loop
    select id into person
      from participants
     where initiative_id = conv.initiative_id and is_organizer
     limit 1;

    if person is null then
      continue;
    end if;

    if conv.kind <> 'member' then
      update support_conversations set author_participant_id = person where handle = conv.handle;
      continue;
    end if;

    select handle into mine
      from support_conversations
     where author_participant_id = person and kind = 'member'
     limit 1;

    if mine is null then
      update support_conversations set author_participant_id = person where handle = conv.handle;
    else
      update support_messages set handle = mine where handle = conv.handle;
      update support_notes set handle = mine
        where handle = conv.handle and not exists (select 1 from support_notes where handle = mine);
      delete from support_conversations where handle = conv.handle;
    end if;
  end loop;
end;
$$;

comment on column support_conversations.owner_role is
  'What the owner WAS when this thread was created. Records history; decides nothing. Threads are found by author_participant_id (migration 1793200000000).';
comment on column support_conversations.author_participant_id is
  'The member who owns this thread, for EVERY kind and role. Null only on a pre-1793200000000 organizer thread whose initiative had no sitting organizer to attribute it to.';

-- Down Migration

comment on column support_conversations.owner_role is null;
comment on column support_conversations.author_participant_id is null;
