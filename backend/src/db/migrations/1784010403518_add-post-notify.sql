-- Records whether an organizer update was posted with a notification to members.
-- Up Migration

alter table posts add column notify boolean not null default false;

-- Down Migration

alter table posts drop column notify;
