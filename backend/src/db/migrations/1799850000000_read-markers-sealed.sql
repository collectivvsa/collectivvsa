-- Keeps a member's read markers, how far they have read in each chat and when they last cleared each
-- references note, as one value encrypted with the group's content key, not as plain times on their row.
-- Up Migration

alter table participants add column read_markers_enc bytea;

grant select (read_markers_enc) on participants to cva_api;
grant update (read_markers_enc) on participants to cva_api;

-- Down Migration

revoke update (read_markers_enc) on participants from cva_api;
revoke select (read_markers_enc) on participants from cva_api;
alter table participants drop column read_markers_enc;
