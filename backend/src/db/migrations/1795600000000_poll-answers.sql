-- Lets a poll take several answers, or a score from 1 to 5 for each option. A vote stays one row per
-- member per poll, holding plain numbers that point into the poll's encrypted options.
-- Up Migration

alter table poll_responses alter column option_index drop not null;
alter table poll_responses add column choices smallint[];
alter table poll_responses add column ratings smallint[];
-- Each vote holds exactly one form, a single choice, several choices or scores, within its allowed range.
alter table poll_responses add constraint poll_responses_one_answer
  check (num_nonnulls(option_index, choices, ratings) = 1);
alter table poll_responses add constraint poll_responses_choices_shape
  check (choices is null or (cardinality(choices) between 1 and 10 and 0 <= all (choices) and 9 >= all (choices)));
alter table poll_responses add constraint poll_responses_ratings_shape
  check (ratings is null or (cardinality(ratings) between 2 and 10 and 0 <= all (ratings) and 5 >= all (ratings) and 0 < any (ratings)));

-- Down Migration

alter table poll_responses drop constraint poll_responses_ratings_shape;
alter table poll_responses drop constraint poll_responses_choices_shape;
alter table poll_responses drop constraint poll_responses_one_answer;
delete from poll_responses where option_index is null;
alter table poll_responses drop column ratings;
alter table poll_responses drop column choices;
alter table poll_responses alter column option_index set not null;
