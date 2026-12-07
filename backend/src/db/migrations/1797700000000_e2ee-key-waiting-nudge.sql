-- Up Migration

grant select (id, initiative_id, status, created_at) on group_key_requests to cva_notification_worker;
grant select (request_id) on group_key_answers to cva_notification_worker;
grant select (co_organizer_state) on participants to cva_notification_worker;

-- Down Migration

revoke select (co_organizer_state) on participants from cva_notification_worker;
revoke select (request_id) on group_key_answers from cva_notification_worker;
revoke select (id, initiative_id, status, created_at) on group_key_requests from cva_notification_worker;
