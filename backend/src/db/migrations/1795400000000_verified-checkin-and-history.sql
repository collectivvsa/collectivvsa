-- Adds when a member checked in to a verified-only strike, which the web server may set, and who may read
-- each participation history entry: every member, or only the organizing team and verified members.
-- Up Migration

alter table verified_event_answers add column checked_in_at timestamptz;
grant update (checked_in_at) on verified_event_answers to cva_api;

alter table participation_events add column audience text not null default 'all' check (audience in ('all', 'verified'));

-- Down Migration

delete from participation_events where audience = 'verified';
alter table participation_events drop column audience;
revoke update (checked_in_at) on verified_event_answers from cva_api;
alter table verified_event_answers drop column checked_in_at;
