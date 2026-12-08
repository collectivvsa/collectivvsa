-- Adds random tokens shared by the reports of the same author and by the reports of the same group, so the
-- operator can see which reports belong together without learning who wrote them or where.
-- Up Migration

alter table reports add column author_ref uuid;
alter table reports add column initiative_ref uuid;

update reports r set author_ref = sub.ref
from (select distinct on (author_participant_id) author_participant_id, gen_random_uuid() as ref
      from reports where author_participant_id is not null) sub
where r.author_participant_id = sub.author_participant_id;

update reports r set initiative_ref = sub.ref
from (select distinct on (initiative_id) initiative_id, gen_random_uuid() as ref from reports) sub
where r.initiative_id = sub.initiative_id;

alter table reports alter column initiative_ref set not null;
alter table reports alter column initiative_ref set default gen_random_uuid();

create index reports_author_ref_idx on reports (author_ref);
create index reports_initiative_ref_idx on reports (initiative_ref);

-- The operator console may read these tokens, but not the member or group they stand for.
grant select (author_ref, initiative_ref) on reports to cva_admin;

-- Down Migration

revoke select (author_ref, initiative_ref) on reports from cva_admin;
drop index if exists reports_initiative_ref_idx;
drop index if exists reports_author_ref_idx;
alter table reports drop column if exists initiative_ref;
alter table reports drop column if exists author_ref;
