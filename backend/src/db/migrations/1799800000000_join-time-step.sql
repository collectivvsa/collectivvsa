-- Stores when a member joined only to the five-minute mark the members list already shows, not to the
-- second, so a copy of the database says no more about when someone joined than the app does.

-- Up Migration

-- The step, five minutes unless the database says otherwise, and a time floored to it.
create function cva_join_time_step_seconds() returns integer language sql stable as $$
  select coalesce(nullif(current_setting('cva.join_time_step_seconds', true), ''), '300')::integer
$$;

create function cva_floor_join_time(t timestamptz) returns timestamptz language sql stable as $$
  select case when cva_join_time_step_seconds() <= 0 then t
              else to_timestamp(floor(extract(epoch from t) / cva_join_time_step_seconds()) * cva_join_time_step_seconds())
         end
$$;

alter table participants alter column joined_at set default cva_floor_join_time(now());

-- Down Migration

alter table participants alter column joined_at set default now();
drop function cva_floor_join_time(timestamptz);
drop function cva_join_time_step_seconds();
