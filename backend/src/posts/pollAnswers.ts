// Poll answers and results. Each member's answer to a poll is one row. A result counts people per option,
// and per score on a score poll, and never shows which options were chosen together.
import type { Pool, PoolClient } from 'pg';
import { splitCount, type SplitCount } from '../vouch/counts.js';

type Queryable = Pool | PoolClient;

export const POLL_ANSWERS = ['one', 'several', 'score'] as const;
export type PollAnswers = (typeof POLL_ANSWERS)[number];

export const SCORE_MAX = 5;

export type StoredPollAnswer =
  | { kind: 'one'; optionIndex: number }
  | { kind: 'several'; choices: number[] }
  | { kind: 'score'; ratings: number[] };

export function answerColumns(answer: StoredPollAnswer): { option_index: number | null; choices: number[] | null; ratings: number[] | null } {
  switch (answer.kind) {
    case 'one':
      return { option_index: answer.optionIndex, choices: null, ratings: null };
    case 'several':
      return { option_index: null, choices: answer.choices, ratings: null };
    case 'score':
      return { option_index: null, choices: null, ratings: answer.ratings };
  }
}

export function answerFromRow(row: { option_index: number | null; choices: number[] | null; ratings: number[] | null }): StoredPollAnswer | null {
  if (row.option_index !== null) return { kind: 'one', optionIndex: row.option_index };
  if (row.choices !== null) return { kind: 'several', choices: row.choices.map(Number) };
  if (row.ratings !== null) return { kind: 'score', ratings: row.ratings.map(Number) };
  return null;
}

export interface RawTallyRow {
  idx: number;
  score: number;
  count: number;
  confirmed: number;
}
export type RawPollTally = RawTallyRow[];

// Counts the answers per option and score, and how many of those people are confirmed members, without
// naming anyone.
export async function tallyPolls(client: Queryable, pollIds: string[], asOf: Date | null): Promise<Map<string, RawPollTally>> {
  if (pollIds.length === 0) return new Map();
  const { rows } = await client.query<{ poll_id: string; idx: number; score: number; count: number; confirmed: number }>(
    `with r as (
       select pr.poll_id, pr.option_index, pr.choices, pr.ratings, pr.confirmed
         from poll_responses pr
        where pr.poll_id = any($1::uuid[])
          and ($2::timestamptz is null or pr.responded_at < $2)
     ), a as (
       select poll_id, option_index::int as idx, 0 as score, confirmed from r where option_index is not null
       union all
       select r.poll_id, c.idx::int, 0, r.confirmed from r cross join lateral unnest(r.choices) as c(idx)
       union all
       select r.poll_id, (s.ord - 1)::int, s.score::int, r.confirmed
         from r cross join lateral unnest(r.ratings) with ordinality as s(score, ord)
        where s.score > 0
     )
     select poll_id, idx, score, count(*)::int as count, (count(*) filter (where confirmed))::int as confirmed
       from a group by poll_id, idx, score
     union all
     select poll_id, -1, 0, count(*)::int, (count(*) filter (where confirmed))::int from r group by poll_id`,
    [pollIds, asOf],
  );
  const byPoll = new Map<string, RawPollTally>();
  for (const row of rows) {
    const list = byPoll.get(row.poll_id) ?? [];
    list.push({ idx: row.idx, score: row.score, count: row.count, confirmed: row.confirmed });
    byPoll.set(row.poll_id, list);
  }
  return byPoll;
}

export async function tallyPoll(client: Queryable, pollId: string, asOf: Date | null): Promise<RawPollTally> {
  return (await tallyPolls(client, [pollId], asOf)).get(pollId) ?? [];
}

export function withOwnAnswer(raw: RawPollTally, answer: StoredPollAnswer, confirmed: boolean): RawPollTally {
  const rows = raw.map((row) => ({ ...row }));
  const bump = (idx: number, score: number) => {
    const row = rows.find((r) => r.idx === idx && r.score === score);
    if (row) {
      row.count += 1;
      if (confirmed) row.confirmed += 1;
    } else {
      rows.push({ idx, score, count: 1, confirmed: confirmed ? 1 : 0 });
    }
  };
  if (answer.kind === 'one') bump(answer.optionIndex, 0);
  else if (answer.kind === 'several') for (const idx of answer.choices) bump(idx, 0);
  else answer.ratings.forEach((score, idx) => score > 0 && bump(idx, score));
  bump(-1, 0);
  return rows;
}

export interface PollTotals {
  counts: number[];
  confirmed: number[];
  scores?: number[][];
  respondents: number;
}

export function totalsFrom(raw: RawPollTally, optionCount: number, answers: PollAnswers): PollTotals {
  const counts = new Array<number>(optionCount).fill(0);
  const confirmed = new Array<number>(optionCount).fill(0);
  const scores = answers === 'score' ? Array.from({ length: optionCount }, () => new Array<number>(SCORE_MAX).fill(0)) : undefined;
  let respondents = 0;
  for (const row of raw) {
    if (row.idx === -1) {
      respondents = row.count;
      continue;
    }
    if (row.idx < 0 || row.idx >= optionCount) continue;
    counts[row.idx]! += row.count;
    confirmed[row.idx]! += row.confirmed;
    if (scores && row.score >= 1 && row.score <= SCORE_MAX) scores[row.idx]![row.score - 1]! += row.count;
  }
  return scores ? { counts, confirmed, scores, respondents } : { counts, confirmed, respondents };
}

// What a closed poll keeps: its options, counts and number of people who answered. Where the group's
// counts are split, the confirmed part is kept with the small-number rule already applied.
export interface FrozenPollResult {
  options: string[];
  counts: number[];
  respondents?: number;
  scores?: number[][];
  split?: SplitCount[];
}

export function frozenResult(options: string[], totals: PollTotals, split: boolean): FrozenPollResult {
  return {
    options,
    counts: totals.counts,
    respondents: totals.respondents,
    ...(totals.scores ? { scores: totals.scores } : {}),
    ...(split ? { split: totals.counts.map((count, i) => splitCount(count, totals.confirmed[i] ?? 0)) } : {}),
  };
}

export function frozenRespondents(result: FrozenPollResult): number {
  return result.respondents ?? result.counts.reduce((a, b) => a + b, 0);
}

export interface PollTallyEntry {
  optionValue: string;
  optionIndex: number;
  count: number;
  split?: SplitCount;
  scores?: number[];
}

// A result as sent lists only the options someone chose, by position and text.
export function wireTally(totals: PollTotals, options: string[] | null, split: boolean): PollTallyEntry[] {
  return wireEntries(options, totals.counts, totals.scores, split ? totals.counts.map((count, i) => splitCount(count, totals.confirmed[i] ?? 0)) : undefined);
}

export function wireFrozenTally(result: FrozenPollResult): PollTallyEntry[] {
  return wireEntries(result.options, result.counts, result.scores, result.split);
}

function wireEntries(options: string[] | null, counts: number[], scores: number[][] | undefined, split: SplitCount[] | undefined): PollTallyEntry[] {
  if (!options) return [];
  const entries: PollTallyEntry[] = [];
  options.forEach((optionValue, i) => {
    const count = counts[i] ?? 0;
    if (count <= 0) return;
    entries.push({
      optionValue,
      optionIndex: i,
      count,
      ...(split?.[i] ? { split: split[i] } : {}),
      ...(scores?.[i] ? { scores: scores[i] } : {}),
    });
  });
  return entries;
}

export function averageScore(scores: number[]): number | null {
  let people = 0;
  let sum = 0;
  scores.forEach((count, i) => {
    people += count;
    sum += count * (i + 1);
  });
  return people === 0 ? null : sum / people;
}

export interface PollAnswerBody {
  optionValue?: string;
  optionValues?: string[];
  optionIndex?: number;
  optionIndexes?: number[];
  scores?: number[];
}

// A vote must fit its poll's kind and name only the poll's own options, without repeats and within its
// limit of choices. Anything else is refused, never adjusted.
export function checkPollAnswer(
  poll: { answers: PollAnswers; maxChoices: number | null; options: string[] },
  body: PollAnswerBody,
): { answer: StoredPollAnswer } | { error: string } {
  const given = [body.optionValue, body.optionValues, body.optionIndex, body.optionIndexes, body.scores].filter((v) => v !== undefined).length;
  if (given !== 1) return { error: 'answer_does_not_fit_poll' };
  const at = (i: number) => (Number.isInteger(i) && i >= 0 && i < poll.options.length ? i : -1);
  if (poll.answers === 'one') {
    if (body.optionValue === undefined && body.optionIndex === undefined) return { error: 'answer_does_not_fit_poll' };
    const optionIndex = body.optionIndex !== undefined ? at(body.optionIndex) : poll.options.indexOf(body.optionValue!);
    return optionIndex < 0 ? { error: 'invalid_option' } : { answer: { kind: 'one', optionIndex } };
  }
  if (poll.answers === 'several') {
    if (body.optionValues === undefined && body.optionIndexes === undefined) return { error: 'answer_does_not_fit_poll' };
    const choices = body.optionIndexes !== undefined ? body.optionIndexes.map(at) : body.optionValues!.map((value) => poll.options.indexOf(value));
    if (choices.some((i) => i < 0)) return { error: 'invalid_option' };
    if (new Set(choices).size !== choices.length) return { error: 'duplicate_choice' };
    if (choices.length < 1 || choices.length > (poll.maxChoices ?? poll.options.length)) return { error: 'too_many_choices' };
    return { answer: { kind: 'several', choices: [...choices].sort((a, b) => a - b) } };
  }
  if (body.scores === undefined) return { error: 'answer_does_not_fit_poll' };
  if (body.scores.length !== poll.options.length) return { error: 'scores_must_match_options' };
  if (body.scores.every((score) => score === 0)) return { error: 'score_at_least_one_option' };
  return { answer: { kind: 'score', ratings: body.scores } };
}

export interface OwnPollAnswer {
  myResponse: string | null;
  myResponseIndex?: number | null;
  myChoices?: string[] | null;
  myChoiceIndexes?: number[] | null;
  myScores?: number[] | null;
}

export function ownAnswerOnWire(answers: PollAnswers, options: string[] | null, answer: StoredPollAnswer | undefined): OwnPollAnswer {
  if (answers === 'several') {
    return {
      myResponse: null,
      myChoices: answer?.kind === 'several' && options ? answer.choices.map((i) => options[i]).filter((o): o is string => o !== undefined) : null,
      myChoiceIndexes: answer?.kind === 'several' ? answer.choices : null,
    };
  }
  if (answers === 'score') {
    return { myResponse: null, myScores: answer?.kind === 'score' ? answer.ratings : null };
  }
  return {
    myResponse: answer?.kind === 'one' && options ? (options[answer.optionIndex] ?? null) : null,
    myResponseIndex: answer?.kind === 'one' ? answer.optionIndex : null,
  };
}
