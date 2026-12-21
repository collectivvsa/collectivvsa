// Your own changes to a count show for you at once. What you took back, or changed, since the last
// five-minute mark is held out of what this screen shows you until the shared counts move past it.
import type { InitiativeSummary, PollTallyEntry, Post } from './types';

export type CountKind = 'members' | 'pledges' | 'strike' | 'meeting' | 'checkins' | 'test' | 'took';

interface Known {
  countsAsOf: string | null;
  addedForYou: ReadonlySet<string>;
}

const known = new Map<string, Known>();
const held = new Map<string, { mark: string; delta: number }>();
const moves = new Map<string, { mark: string; from: Array<[number, number]>; to: Array<[number, number]> }>();

const countKey = (initiativeId: string, kind: CountKind) => `${initiativeId}:${kind}`;
const shiftKey = (shiftId: string) => `shift:${shiftId}`;

export function noteCounts(initiativeId: string, countsAsOf: string | null | undefined, addedForYou: readonly string[] | undefined): void {
  if (countsAsOf === undefined) return;
  known.set(initiativeId, { countsAsOf, addedForYou: new Set(addedForYou ?? []) });
  for (const [key, hold] of held) {
    if (key.startsWith(`${initiativeId}:`) && hold.mark !== countsAsOf) held.delete(key);
  }
}

export function noteTakenBack(initiativeId: string, kind: CountKind): void {
  const last = known.get(initiativeId);
  if (!last?.countsAsOf || last.addedForYou.has(kind)) return;
  const key = countKey(initiativeId, kind);
  const prev = held.get(key);
  held.set(key, { mark: last.countsAsOf, delta: (prev && prev.mark === last.countsAsOf ? prev.delta : 0) - 1 });
}

export function shownCount(initiativeId: string, kind: CountKind, count: number, countsAsOf: string | null | undefined): number {
  const hold = held.get(countKey(initiativeId, kind));
  return hold && countsAsOf && hold.mark === countsAsOf ? Math.max(0, count + hold.delta) : count;
}

type SummaryCountField = 'pledgeCount' | 'strikeCommitmentCount' | 'meetingCommitmentCount' | 'testCommittedCount' | 'testTookPartCount';
type SummarySplitField = 'pledges' | 'strike' | 'meeting' | 'test' | 'testTookPart';
const SUMMARY_FIELDS: Array<[CountKind, SummaryCountField, SummarySplitField]> = [
  ['pledges', 'pledgeCount', 'pledges'],
  ['strike', 'strikeCommitmentCount', 'strike'],
  ['meeting', 'meetingCommitmentCount', 'meeting'],
  ['test', 'testCommittedCount', 'test'],
  ['took', 'testTookPartCount', 'testTookPart'],
];

export function withOwnCounts(summary: InitiativeSummary): InitiativeSummary {
  noteCounts(summary.id, summary.countsAsOf, summary.addedForYou);
  const out: InitiativeSummary = { ...summary };
  const split = summary.split ? { ...summary.split } : summary.split;
  for (const [kind, field, splitField] of SUMMARY_FIELDS) {
    const value = summary[field];
    if (typeof value === 'number') out[field] = shownCount(summary.id, kind, value, summary.countsAsOf);
    const part = split?.[splitField];
    if (split && part) split[splitField] = { ...part, all: shownCount(summary.id, kind, part.all, summary.countsAsOf) };
  }
  if (split !== undefined) out.split = split;
  return out;
}

export function withOwnCount<T extends { count: number; countsAsOf?: string | null; addedForYou?: string[] }>(initiativeId: string, kind: CountKind, reply: T): T {
  noteCounts(initiativeId, reply.countsAsOf, reply.addedForYou);
  return { ...reply, count: shownCount(initiativeId, kind, reply.count, reply.countsAsOf) };
}

const shiftKnown = new Map<string, { countsAsOf: string | null; mine: boolean; added: boolean }>();

export function noteShift(shiftId: string, countsAsOf: string | null | undefined, mine: boolean, added: boolean): void {
  if (countsAsOf === undefined) return;
  shiftKnown.set(shiftId, { countsAsOf, mine, added });
  const hold = held.get(shiftKey(shiftId));
  if (hold && hold.mark !== countsAsOf) held.delete(shiftKey(shiftId));
}

export function noteShiftTakenBack(shiftId: string): void {
  const last = shiftKnown.get(shiftId);
  if (!last?.countsAsOf || !last.mine || last.added) return;
  held.set(shiftKey(shiftId), { mark: last.countsAsOf, delta: -1 });
}

export function shownShiftCount(shiftId: string, count: number, countsAsOf: string | null | undefined): number {
  const hold = held.get(shiftKey(shiftId));
  return hold && countsAsOf && hold.mark === countsAsOf ? Math.max(0, count + hold.delta) : count;
}

function contribution(answer: { myResponseIndex?: number | null; myChoiceIndexes?: number[] | null; myScores?: number[] | null }): Array<[number, number]> {
  if (typeof answer.myResponseIndex === 'number') return [[answer.myResponseIndex, 0]];
  if (answer.myChoiceIndexes) return answer.myChoiceIndexes.map((i) => [i, 0] as [number, number]);
  if (answer.myScores) return answer.myScores.flatMap((s, i) => (s > 0 ? [[i, s] as [number, number]] : []));
  return [];
}

export function noteVoteChanged(before: Post, after: Post): void {
  if (!before.tallyAsOf || before.myAnswerAdded !== false) return;
  const from = contribution(before);
  if (from.length === 0) return;
  const prev = moves.get(before.id);
  moves.set(before.id, {
    mark: before.tallyAsOf,
    from: prev && prev.mark === before.tallyAsOf ? prev.from : from,
    to: contribution(after),
  });
}

export function shownTally(post: Post): PollTallyEntry[] | undefined {
  const tally = post.tally;
  const move = moves.get(post.id);
  if (!tally || !move || post.myAnswerAdded !== false || move.mark !== post.tallyAsOf) return tally;
  const entries: PollTallyEntry[] = tally.map((e) => ({ ...e, ...(e.scores ? { scores: [...e.scores] } : {}) }));
  const optionAt = (i: number): PollTallyEntry => {
    let entry = entries.find((e) => e.optionIndex === i);
    if (!entry) {
      entry = { optionValue: post.options?.[i] ?? '', optionIndex: i, count: 0 };
      entries.push(entry);
    }
    return entry;
  };
  const apply = (pairs: Array<[number, number]>, sign: 1 | -1) => {
    for (const [i, score] of pairs) {
      const entry = optionAt(i);
      entry.count = Math.max(0, entry.count + sign);
      if (score > 0 && entry.scores) entry.scores[score - 1] = Math.max(0, (entry.scores[score - 1] ?? 0) + sign);
    }
  };
  apply(move.from, -1);
  apply(move.to, 1);
  return entries.filter((e) => e.count > 0).sort((a, b) => (a.optionIndex ?? 0) - (b.optionIndex ?? 0));
}

export function forgetOwnCounts(): void {
  known.clear();
  held.clear();
  moves.clear();
  shiftKnown.clear();
}
