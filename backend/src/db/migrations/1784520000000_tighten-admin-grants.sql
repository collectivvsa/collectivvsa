-- Up Migration

revoke delete on initiatives from cva_api;

revoke select (initiative_id) on participants from cva_admin;
revoke select (initiative_id) on posts from cva_admin;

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
