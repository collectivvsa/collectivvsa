-- Encrypts poll options under the group's content key (options_enc), and stores each vote as the position
-- of the chosen option rather than its text.
-- Up Migration
alter table posts add column options_enc bytea;
alter table posts drop column options;

alter table poll_responses add column option_index integer not null default 0;
alter table poll_responses alter column option_index drop default;
alter table poll_responses drop column option_value;

-- Down Migration
alter table posts add column options jsonb;
alter table posts drop column options_enc;

alter table poll_responses add column option_value text not null default '';
alter table poll_responses alter column option_value drop default;
alter table poll_responses drop column option_index;
