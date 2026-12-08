// The fingerprint each member's answer is stored under, in place of their member id: an HMAC-SHA-256 of
// the kind of answer, the poll or event it belongs to and the member's id, under a key derived from the
// group's content key, so a copy of the database cannot say who answered and the link dies with the group.
import { createHmac } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

export interface AnswerKeyManager {
  deriveDekSubkey(dekRef: string, info: string): Promise<Buffer>;
}

export type AnswerTable = 'poll' | 'strike' | 'meeting' | 'test' | 'verified' | 'pledge';

export const VERIFIED_KINDS = ['meeting', 'strike', 'test'] as const;

const ANSWER_LINK_INFO = 'answer-links-v1';

export function answerLinkKey(km: AnswerKeyManager, dekRef: string): Promise<Buffer> {
  return km.deriveDekSubkey(dekRef, ANSWER_LINK_INFO);
}

// The fingerprint itself, in hex.
export function answerLink(key: Buffer, table: AnswerTable, scope: string, participantId: string): string {
  return createHmac('sha256', key).update(`${table}:${scope}:${participantId}`).digest('hex');
}

export interface AnswerSeat {
  participantId: string;
  initiativeId: string;
  confirmed: boolean;
  key: Buffer;
}

// A member's group, whether they are confirmed, and the group's fingerprint key, read together.
export async function answerSeat(db: Queryable, km: AnswerKeyManager, participantId: string): Promise<AnswerSeat | null> {
  const { rows } = await db.query<{ initiative_id: string; content_dek_ref: string; confirmed: boolean }>(
    `select p.initiative_id, i.content_dek_ref, p.confirmed
       from participants p join initiatives i on i.id = p.initiative_id
      where p.id = $1`,
    [participantId],
  );
  const row = rows[0];
  if (!row) return null;
  return { participantId, initiativeId: row.initiative_id, confirmed: row.confirmed, key: await answerLinkKey(km, row.content_dek_ref) };
}

export function seatLink(seat: AnswerSeat, table: AnswerTable, scope = ''): string {
  return answerLink(seat.key, table, scope, seat.participantId);
}

const TABLE_NAME: Record<AnswerTable, string> = {
  poll: 'poll_responses',
  strike: 'strike_commitments',
  meeting: 'meeting_commitments',
  test: 'test_commitments',
  verified: 'verified_event_answers',
  pledge: 'authorization_pledges',
};

// Before a member's answer is written, their own row from before in that table, if any, is moved onto the
// fingerprint, so a member never has one row of each kind.
export async function adoptLegacyAnswer(client: Queryable, seat: AnswerSeat, table: AnswerTable, scope = ''): Promise<void> {
  const name = TABLE_NAME[table];
  const params: unknown[] = [seatLink(seat, table, scope), seat.confirmed, seat.participantId];
  let scoped = '';
  if (table === 'poll') {
    scoped = ' and poll_id = $4';
    params.push(scope);
  } else if (table === 'verified') {
    scoped = ' and initiative_id = $4 and kind = $5';
    params.push(seat.initiativeId, scope);
  }
  await client.query(`update ${name} set member_link = $1, confirmed = $2, participant_id = null where participant_id = $3${scoped}`, params);
}

async function pollIdsOf(db: Queryable, initiativeId: string): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>("select id from posts where initiative_id = $1 and type = 'poll'", [initiativeId]);
  return rows.map((r) => r.id);
}

// Deletes every answer a member gave, in all six tables, as they leave. Returns the polls they had voted in,
// so their totals can be announced again.
export async function deleteAnswersForMember(client: Queryable, km: AnswerKeyManager, participantId: string): Promise<string[]> {
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return [];
  for (const [table, name] of [
    ['strike', 'strike_commitments'],
    ['meeting', 'meeting_commitments'],
    ['test', 'test_commitments'],
    ['pledge', 'authorization_pledges'],
  ] as const) {
    await client.query(`delete from ${name} where initiative_id = $1 and member_link = $2`, [seat.initiativeId, seatLink(seat, table)]);
  }
  await client.query('delete from verified_event_answers where initiative_id = $1 and member_link = any($2::text[])', [
    seat.initiativeId,
    VERIFIED_KINDS.map((kind) => seatLink(seat, 'verified', kind)),
  ]);
  const polls = await pollIdsOf(client, seat.initiativeId);
  if (polls.length === 0) return [];
  const { rows } = await client.query<{ poll_id: string }>(
    'delete from poll_responses where member_link = any($1::text[]) returning poll_id',
    [polls.map((pollId) => seatLink(seat, 'poll', pollId))],
  );
  return rows.map((r) => r.poll_id);
}

// When a member becomes confirmed, their answers given before are counted as confirmed from then on.
export async function confirmAnswersForMember(client: Queryable, km: AnswerKeyManager, participantId: string): Promise<void> {
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return;
  for (const [table, name] of [
    ['strike', 'strike_commitments'],
    ['meeting', 'meeting_commitments'],
    ['test', 'test_commitments'],
    ['pledge', 'authorization_pledges'],
  ] as const) {
    await client.query(`update ${name} set confirmed = true where initiative_id = $1 and member_link = $2`, [seat.initiativeId, seatLink(seat, table)]);
  }
  await client.query('update verified_event_answers set confirmed = true where initiative_id = $1 and member_link = any($2::text[])', [
    seat.initiativeId,
    VERIFIED_KINDS.map((kind) => seatLink(seat, 'verified', kind)),
  ]);
  const polls = await pollIdsOf(client, seat.initiativeId);
  if (polls.length > 0) {
    await client.query('update poll_responses set confirmed = true where member_link = any($1::text[])', [
      polls.map((pollId) => seatLink(seat, 'poll', pollId)),
    ]);
  }
}
