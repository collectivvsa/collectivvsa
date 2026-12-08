-- Adds post_ref, a random token shared by every report of the same post, so the operator can group them
-- without learning which post it is.
-- Up Migration

alter table reports add column post_ref uuid;

update reports r set post_ref = sub.ref
from (select distinct on (post_id) post_id, gen_random_uuid() as ref from reports where post_id is not null) sub
where r.post_id = sub.post_id;
update reports set post_ref = handle where post_ref is null;

alter table reports alter column post_ref set not null;
alter table reports alter column post_ref set default gen_random_uuid();
create index reports_post_ref_idx on reports (post_ref);

-- The operator console may read the token.
grant select (post_ref) on reports to cva_admin;

-- Down Migration

revoke select (post_ref) on reports from cva_admin;
drop index if exists reports_post_ref_idx;
alter table reports drop column if exists post_ref;
