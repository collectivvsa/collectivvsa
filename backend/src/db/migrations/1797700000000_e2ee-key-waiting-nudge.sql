-- Lets the notification sender tell the organizers when a newcomer has waited for the group key. It may
-- read a request's id, group, status and time, whether it has an answer, and members' co-organizer
-- standing, never whose request it is.
-- Up Migration

grant select (id, initiative_id, status, created_at) on group_key_requests to cva_notification_worker;
grant select (request_id) on group_key_answers to cva_notification_worker;
grant select (co_organizer_state) on participants to cva_notification_worker;

-- Down Migration

revoke select (co_organizer_state) on participants from cva_notification_worker;
revoke select (request_id) on group_key_answers from cva_notification_worker;
revoke select (id, initiative_id, status, created_at) on group_key_requests from cva_notification_worker;
