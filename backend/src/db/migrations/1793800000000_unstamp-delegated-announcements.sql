-- Clears the organizer id stamped on organizer-voice announcements that a co-organizer wrote, so those
-- announcements are not deleted when that organizer leaves the group. Groups under a legal hold are left
-- unchanged.
-- Up Migration

update posts p
   set author_participant_id = null
 where p.author_type = 'organizer'
   and p.actor_recorded
   and p.author_participant_id is not null
   and not exists (select 1 from initiatives i where i.id = p.initiative_id and i.legal_hold);

-- Down Migration

select 1;
