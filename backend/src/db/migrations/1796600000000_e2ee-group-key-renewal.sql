-- Records when a group's key is due for renewal, so a member's app holding the newest key can make the
-- next epoch. The key itself is made in a member's app, never on the server.
-- Up Migration

-- On the group's newest epoch: the time from which a member's app holding it may make the next one.
alter table group_key_epochs add column renew_due_at timestamptz;

-- Whenever member records are deleted, sets renewal due at the later of now and a day after the newest
-- epoch was made, never moving an earlier time later. Runs with its owner's rights and writes only this
-- column.
create function cva_group_key_renewal_after_leave() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update group_key_epochs e
     set renew_due_at = least(coalesce(e.renew_due_at, 'infinity'::timestamptz), greatest(now(), e.created_at + interval '1 day'))
    from (select distinct initiative_id from gone) g
   where e.initiative_id = g.initiative_id
     and e.epoch = (select max(m.epoch) from group_key_epochs m where m.initiative_id = g.initiative_id);
  return null;
end;
$$;

create trigger group_key_renewal_after_leave
  after delete on participants
  referencing old table as gone
  for each statement
  execute function cva_group_key_renewal_after_leave();

-- Down Migration

drop trigger if exists group_key_renewal_after_leave on participants;
drop function if exists cva_group_key_renewal_after_leave();
alter table group_key_epochs drop column if exists renew_due_at;
