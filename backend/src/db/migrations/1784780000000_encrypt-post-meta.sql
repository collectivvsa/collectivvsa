-- Moves a post's display details (event marks, notify and automatic flags, the organizer's agreement, poll
-- closing time) into one column encrypted under the group's content key (meta_enc).
-- Up Migration

alter table posts add column meta_enc bytea;
alter table posts drop column closes_at;
alter table posts drop column organizer_agreed;
alter table posts drop column strike_event;
alter table posts drop column meeting_event;
alter table posts drop column notify;
alter table posts drop column automated;

-- Down Migration

alter table posts add column closes_at timestamptz;
alter table posts add column organizer_agreed boolean not null default false;
alter table posts add column strike_event text check (strike_event in ('cancelled', 'completed'));
alter table posts add column meeting_event text check (meeting_event in ('cancelled', 'completed'));
alter table posts add column notify boolean not null default false;
alter table posts add column automated boolean not null default false;
alter table posts drop column meta_enc;
