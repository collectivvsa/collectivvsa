-- Takes away the web server's right to delete a group row, and the operator console's read access to the
-- group reference on members, posts, commitments and pledges.
-- Up Migration

-- Deleting a group is left to the closing process.
revoke delete on initiatives from cva_api;

-- The group reference is the group's invite code, so the operator console may not read it on members or
-- posts.
revoke select (initiative_id) on participants from cva_admin;
revoke select (initiative_id) on posts from cva_admin;

-- On commitments and pledges, the operator console may read only the time, which is enough to count rows.
revoke select (initiative_id) on strike_commitments from cva_admin;
revoke select (initiative_id) on meeting_commitments from cva_admin;
revoke select (initiative_id) on authorization_pledges from cva_admin;
grant select (committed_at) on strike_commitments to cva_admin;
grant select (committed_at) on meeting_commitments to cva_admin;
grant select (pledged_at) on authorization_pledges to cva_admin;

-- Down Migration

revoke select (committed_at) on strike_commitments from cva_admin;
revoke select (committed_at) on meeting_commitments from cva_admin;
revoke select (pledged_at) on authorization_pledges from cva_admin;
grant select (initiative_id) on strike_commitments to cva_admin;
grant select (initiative_id) on meeting_commitments to cva_admin;
grant select (initiative_id) on authorization_pledges to cva_admin;
grant select (initiative_id) on participants to cva_admin;
grant select (initiative_id) on posts to cva_admin;
grant delete on initiatives to cva_api;
