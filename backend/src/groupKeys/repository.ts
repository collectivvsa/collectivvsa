// The server side of the group key. It stores only values it cannot open or check: the key sealed to
// members' public keys, the invite words' secret locked under each epoch, and newcomers' proofs. It
// decides who may store or read each, and members' apps check whether a copy or proof is genuine.
import type { Pool, PoolClient } from 'pg';
import { firstPerHandle } from '../lib/firstPerHandle.js';

type Queryable = Pool | PoolClient;

export interface GroupKeyEpoch {
  epoch: number;
  inviteSecretLocked: string;
}

// Every epoch of the group's key, or those after a given one, each with the invite words' secret locked
// under it.
export async function listEpochs(db: Queryable, initiativeId: string, since: number | null = null): Promise<GroupKeyEpoch[]> {
  const { rows } = await db.query<{ epoch: number; invite_secret_locked: string }>(
    'select epoch, invite_secret_locked from group_key_epochs where initiative_id = $1 and ($2::int is null or epoch > $2) order by epoch',
    [initiativeId, since],
  );
  return rows.map((r) => ({ epoch: r.epoch, inviteSecretLocked: r.invite_secret_locked }));
}

// A member's own copies of the group key, only those sealed to the public key now on their record.
export async function myGrants(
  db: Queryable,
  initiativeId: string,
  participantId: string,
  since: number | null = null,
): Promise<Array<{ epoch: number; sealedKey: string }>> {
  const { rows } = await db.query<{ epoch: number; sealed_key: string }>(
    `select g.epoch, g.sealed_key
       from group_key_grants g join participants p on p.id = g.participant_id
      where g.initiative_id = $1 and g.participant_id = $2 and g.public_key = p.public_key
        and ($3::int is null or g.epoch > $3)
      order by g.epoch`,
    [initiativeId, participantId, since],
  );
  return rows.map((r) => ({ epoch: r.epoch, sealedKey: r.sealed_key }));
}

// Holding an epoch means an own copy under the public key now on the member's record, for a member who can
// still sign in with a member password or a live organizer credential. A hand-over not yet kept does not
// count.
const OWN_COPIES = `
  select g.participant_id, g.epoch
    from group_key_grants g join participants p on p.id = g.participant_id
   where g.initiative_id = $1 and g.public_key = p.public_key and g.sealed_key like any (array['s1.%', 's2.%'])
     and (p.password_hash is not null
          or exists (select 1 from organizer_credentials oc where oc.participant_id = p.id and oc.revoked_at is null))`;

// The live epochs: those at least one such member holds. Only these can still be handed to a newcomer.
export async function liveEpochs(db: Queryable, initiativeId: string): Promise<number[]> {
  const { rows } = await db.query<{ epoch: number }>(
    `select e.epoch from group_key_epochs e
      where e.initiative_id = $1 and exists (select 1 from (${OWN_COPIES}) o where o.epoch = e.epoch)
      order by e.epoch`,
    [initiativeId],
  );
  return rows.map((r) => r.epoch);
}

export async function ownEpochs(db: Queryable, initiativeId: string, participantId: string): Promise<number[]> {
  const { rows } = await db.query<{ epoch: number }>(
    `select epoch from (${OWN_COPIES}) o where o.participant_id = $2 order by epoch`,
    [initiativeId, participantId],
  );
  return rows.map((r) => r.epoch);
}

// Holding any epoch lets a member's app see and answer newcomers' requests. Holding every live epoch ends
// the member's own request, and holding the newest live one lets their app make the next epoch.
export async function hasStanding(db: Queryable, initiativeId: string, participantId: string): Promise<boolean> {
  return (await ownEpochs(db, initiativeId, participantId)).length > 0;
}

export async function holdsEveryLiveEpoch(db: Queryable, initiativeId: string, participantId: string): Promise<boolean> {
  const [live, own] = await Promise.all([liveEpochs(db, initiativeId), ownEpochs(db, initiativeId, participantId)]);
  return own.length > 0 && live.every((e) => own.includes(e));
}

export async function holdsLatestEpoch(db: Queryable, initiativeId: string, participantId: string): Promise<boolean> {
  const [live, own] = await Promise.all([liveEpochs(db, initiativeId), ownEpochs(db, initiativeId, participantId)]);
  const newest = live.at(-1);
  return newest !== undefined && own.includes(newest);
}

export type FirstEpochOutcome = 'made' | 'exists' | 'no_public_key' | 'not_a_lead';

// The group's first key, made in the browser of the organizer or a co-organizer. One transaction stores
// epoch 1 and the maker's own copy, only while no epoch exists and the maker is still one of the
// organizers.
export async function createFirstEpoch(
  pool: Pool,
  initiativeId: string,
  participantId: string,
  blobs: { inviteSecretLocked: string; sealedKey: string },
  isLeadNow: (client: PoolClient) => Promise<boolean>,
): Promise<FirstEpochOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    if (!(await isLeadNow(client))) {
      await client.query('rollback');
      return 'not_a_lead';
    }
    const { rows: me } = await client.query<{ public_key: string | null }>(
      'select public_key from participants where id = $1 and initiative_id = $2 for share',
      [participantId, initiativeId],
    );
    if (!me[0]?.public_key) {
      await client.query('rollback');
      return 'no_public_key';
    }
    const { rows: made } = await client.query(
      `insert into group_key_epochs (initiative_id, epoch, invite_secret_locked, created_by_participant_id)
       values ($1, 1, $2, $3)
       on conflict (initiative_id, epoch) do nothing
       returning epoch`,
      [initiativeId, blobs.inviteSecretLocked, participantId],
    );
    if (!made[0]) {
      await client.query('rollback');
      return 'exists';
    }
    await client.query(
      `insert into group_key_grants (initiative_id, epoch, participant_id, public_key, sealed_key, granted_by_participant_id)
       values ($1, 1, $2, $3, $4, $2)`,
      [initiativeId, participantId, me[0].public_key, blobs.sealedKey],
    );
    await client.query('commit');
    return 'made';
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// The next epoch is due from a time the database sets when member records are deleted, read as of the
// member lists' five-minute boundary, or at once when no member who can sign in holds the newest epoch
// while an older one is still held.
export async function renewalDue(db: Queryable, initiativeId: string, asOf: Date | null): Promise<boolean> {
  const { rows } = await db.query(
    `select 1 from group_key_epochs
      where initiative_id = $1 and epoch = (select max(epoch) from group_key_epochs where initiative_id = $1)
        and renew_due_at <= coalesce($2::timestamptz, now())`,
    [initiativeId, asOf],
  );
  return rows.length > 0 || (await newestEpochLost(db, initiativeId));
}

export async function newestEpoch(db: Queryable, initiativeId: string): Promise<number | null> {
  const { rows } = await db.query<{ newest: number | null }>('select max(epoch) as newest from group_key_epochs where initiative_id = $1', [initiativeId]);
  return rows[0]?.newest ?? null;
}

export async function newestEpochLost(db: Queryable, initiativeId: string): Promise<boolean> {
  const { rows } = await db.query<{ newest: number | null }>('select max(epoch) as newest from group_key_epochs where initiative_id = $1', [initiativeId]);
  const newest = rows[0]?.newest ?? null;
  const live = await liveEpochs(db, initiativeId);
  return newest !== null && live.length > 0 && !live.includes(newest);
}

export type NextEpochOutcome = 'made' | 'not_next' | 'no_standing' | 'not_due';

// The next epoch, made in a member's app holding the newest live one, only once due and only as the epoch
// right after the newest. Stored with the maker's own copy and the invite words' secret locked under the
// new key. The time it fell due is then cleared.
export async function makeNextEpoch(
  pool: Pool,
  initiativeId: string,
  participantId: string,
  asOf: Date | null,
  next: { epoch: number; inviteSecretLocked: string; sealedKey: string },
  copies: ReadonlyArray<{ handle: string; sealedKey: string }> = [],
): Promise<NextEpochOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: latest } = await client.query<{ epoch: number; due: boolean }>(
      `select epoch, coalesce(renew_due_at <= coalesce($2::timestamptz, now()), false) as due
         from group_key_epochs where initiative_id = $1
        order by epoch desc limit 1
        for update`,
      [initiativeId, asOf],
    );
    await client.query('select 1 from participants where id = $1 and initiative_id = $2 for share', [participantId, initiativeId]);
    const outcome: NextEpochOutcome | null = !latest[0] || next.epoch !== latest[0].epoch + 1
      ? 'not_next'
      : !(await holdsLatestEpoch(client, initiativeId, participantId))
        ? 'no_standing'
        : !latest[0].due && !(await newestEpochLost(client, initiativeId)) ? 'not_due' : null;
    if (outcome) {
      await client.query('rollback');
      return outcome;
    }
    await client.query(
      `insert into group_key_epochs (initiative_id, epoch, invite_secret_locked, created_by_participant_id) values ($1, $2, $3, $4)`,
      [initiativeId, next.epoch, next.inviteSecretLocked, participantId],
    );
    await client.query(
      `insert into group_key_grants (initiative_id, epoch, participant_id, public_key, sealed_key, granted_by_participant_id)
       select $1, $2, id, public_key, $4, id from participants where id = $3`,
      [initiativeId, next.epoch, participantId, next.sealedKey],
    );
    // A copy is kept only for a member, never the maker, whose advance request is under the public key now
    // on their record. Whether it is genuine is checked in that member's app.
    if (copies.length > 0) {
      const kept = firstPerHandle(copies);
      await client.query(
        `insert into group_key_renewal_copies (initiative_id, epoch, participant_id, public_key, sealed_key)
         select $1, $2, p.id, p.public_key, c.sealed_key
           from unnest($3::text[], $4::text[]) as c(handle, sealed_key)
           join participants p on p.initiative_id = $1 and p.handle = c.handle and p.id <> $5
           join group_key_advance_requests a on a.participant_id = p.id and a.public_key = p.public_key
         on conflict do nothing`,
        [initiativeId, next.epoch, kept.map((c) => c.handle), kept.map((c) => c.sealedKey), participantId],
      );
    }
    await client.query('update group_key_epochs set renew_due_at = null where initiative_id = $1 and epoch = $2', [initiativeId, latest[0]!.epoch]);
    await client.query('commit');
    return 'made';
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export type RestartOutcome = 'made' | 'none' | 'held' | 'not_next' | 'no_public_key';

// A fresh key with new invite words, made in the app of the organizer or a co-organizer, only while no
// member who can sign in holds any epoch. Every copy, hand-over and renewal copy of an older epoch is
// deleted, and so is every request made in advance.
export async function restartGroupKey(
  client: PoolClient,
  initiativeId: string,
  participantId: string,
  next: { epoch: number; inviteSecretLocked: string; sealedKey: string },
): Promise<RestartOutcome> {
  const { rows: latest } = await client.query<{ epoch: number }>(
    'select epoch from group_key_epochs where initiative_id = $1 order by epoch desc limit 1 for update',
    [initiativeId],
  );
  if (!latest[0]) return 'none';
  if ((await liveEpochs(client, initiativeId)).length > 0) return 'held';
  if (next.epoch !== latest[0].epoch + 1) return 'not_next';
  const { rows: me } = await client.query<{ public_key: string | null }>(
    'select public_key from participants where id = $1 and initiative_id = $2 for share',
    [participantId, initiativeId],
  );
  if (!me[0]?.public_key) return 'no_public_key';
  await client.query(
    `insert into group_key_epochs (initiative_id, epoch, invite_secret_locked, created_by_participant_id) values ($1, $2, $3, $4)`,
    [initiativeId, next.epoch, next.inviteSecretLocked, participantId],
  );
  await client.query(
    `insert into group_key_grants (initiative_id, epoch, participant_id, public_key, sealed_key, granted_by_participant_id)
     values ($1, $2, $3, $4, $5, $3)`,
    [initiativeId, next.epoch, participantId, me[0].public_key, next.sealedKey],
  );
  await client.query('update group_key_epochs set renew_due_at = null where initiative_id = $1 and epoch = $2', [initiativeId, latest[0].epoch]);
  await client.query('delete from group_key_grants where initiative_id = $1 and epoch < $2', [initiativeId, next.epoch]);
  await client.query('delete from group_key_hand_overs where initiative_id = $1 and epoch < $2', [initiativeId, next.epoch]);
  await client.query('delete from group_key_renewal_copies where initiative_id = $1 and epoch < $2', [initiativeId, next.epoch]);
  await client.query('delete from group_key_advance_requests where initiative_id = $1', [initiativeId]);
  return 'made';
}

export interface RequestAnswer {
  decision: 'grant' | 'refuse';
  handOvers: Array<{ epoch: number; sealedKey: string }>;
}

export interface MyRequest {
  status: 'waiting' | 'granted';
  createdAt: Date;
  wordsLocked: string;
  answers: RequestAnswer[];
}

// A member's own latest request, only if made for the public key now on their record. While it waits it
// comes with the newest answers members' apps gave it, at most fifty, for the member's app to check.
export async function myLatestRequest(db: Queryable, participantId: string): Promise<MyRequest | null> {
  const { rows } = await db.query<{ id: string; status: MyRequest['status']; created_at: Date; words_locked: string }>(
    `select r.id, r.status, r.created_at, r.words_locked
       from group_key_requests r join participants p on p.id = r.participant_id
      where r.participant_id = $1 and r.public_key = p.public_key
      order by r.created_at desc limit 1`,
    [participantId],
  );
  const request = rows[0];
  if (!request) return null;
  const answers: RequestAnswer[] = [];
  if (request.status === 'waiting') {
    const { rows: given } = await db.query<{ id: string; decision: RequestAnswer['decision']; epoch: number | null; sealed_key: string | null }>(
      `select a.id, a.decision, h.epoch, h.sealed_key
         from (select id, decision, answered_at from group_key_answers where request_id = $1
                order by answered_at desc, id desc limit ${ANSWERS_SHOWN}) a
         left join group_key_hand_overs h on h.answer_id = a.id
        order by a.answered_at, a.id, h.epoch`,
      [request.id],
    );
    const byAnswer = new Map<string, RequestAnswer>();
    for (const row of given) {
      let answer = byAnswer.get(row.id);
      if (!answer) {
        answer = { decision: row.decision, handOvers: [] };
        byAnswer.set(row.id, answer);
        answers.push(answer);
      }
      if (row.epoch !== null && row.sealed_key !== null) answer.handOvers.push({ epoch: row.epoch, sealedKey: row.sealed_key });
    }
  }
  return { status: request.status, createdAt: request.created_at, wordsLocked: request.words_locked, answers };
}

export type OwnCopiesOutcome = 'stored' | 'no_public_key' | 'no_copy';

// A member's own copies, sealed in their app. Each replaces their own copy for that epoch, or is the first
// for an epoch a renewal left for them or one handed over to their waiting request. Otherwise all are
// refused. Once they hold every live epoch, their request is marked granted and its answers are deleted.
export async function storeOwnCopies(
  pool: Pool,
  initiativeId: string,
  participantId: string,
  copies: Array<{ epoch: number; sealedKey: string }>,
): Promise<OwnCopiesOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: me } = await client.query<{ public_key: string | null }>(
      'select public_key from participants where id = $1 and initiative_id = $2 for share',
      [participantId, initiativeId],
    );
    if (!me[0]?.public_key) {
      await client.query('rollback');
      return 'no_public_key';
    }
    if (new Set(copies.map((c) => c.epoch)).size !== copies.length) {
      await client.query('rollback');
      return 'no_copy';
    }
    await client.query('select epoch from group_key_epochs where initiative_id = $1 order by epoch desc limit 1 for share', [initiativeId]);
    const publicKey = me[0].public_key;
    const { rows: waiting } = await client.query<{ id: string }>(
      `select id from group_key_requests
        where initiative_id = $1 and participant_id = $2 and status = 'waiting' and public_key = $3
        for update`,
      [initiativeId, participantId, publicKey],
    );
    const requestId = waiting[0]?.id ?? null;
    for (const copy of copies) {
      const { rowCount } = await client.query(
        `update group_key_grants
            set sealed_key = $5, granted_by_participant_id = $3, granted_at = now()
          where initiative_id = $1 and epoch = $2 and participant_id = $3 and public_key = $4`,
        [initiativeId, copy.epoch, participantId, publicKey, copy.sealedKey],
      );
      if (rowCount === 1) continue;
      const { rowCount: renewed } = await client.query(
        `insert into group_key_grants (initiative_id, epoch, participant_id, public_key, sealed_key, granted_by_participant_id)
         select $1, $2, $3, $4, $5, $3
          where exists (
            select 1 from group_key_renewal_copies c
             where c.initiative_id = $1 and c.epoch = $2 and c.participant_id = $3 and c.public_key = $4)
         on conflict (initiative_id, epoch, participant_id) do nothing`,
        [initiativeId, copy.epoch, participantId, publicKey, copy.sealedKey],
      );
      if (renewed === 1) continue;
      const { rowCount: inserted } = requestId
        ? await client.query(
          `insert into group_key_grants (initiative_id, epoch, participant_id, public_key, sealed_key, granted_by_participant_id)
           select $1, $2, $3, $4, $5, $3
            where exists (
              select 1 from group_key_hand_overs h join group_key_answers a on a.id = h.answer_id
               where a.request_id = $6 and h.epoch = $2)
           on conflict (initiative_id, epoch, participant_id) do nothing`,
          [initiativeId, copy.epoch, participantId, publicKey, copy.sealedKey, requestId],
        )
        : { rowCount: 0 };
      if (inserted !== 1) {
        await client.query('rollback');
        return 'no_copy';
      }
    }
    if (requestId && (await holdsEveryLiveEpoch(client, initiativeId, participantId))) {
      await client.query(`update group_key_requests set status = 'granted', decided_at = now() where id = $1`, [requestId]);
      await client.query('delete from group_key_answers where request_id = $1', [requestId]);
    }
    // A renewal copy is deleted once the member's own copy of that epoch is stored.
    await client.query(
      `delete from group_key_renewal_copies c
        where c.participant_id = $1
          and exists (select 1 from group_key_grants g where g.participant_id = $1 and g.epoch = c.epoch and g.public_key = $2)`,
      [participantId, publicKey],
    );
    await client.query('commit');
    return 'stored';
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// A member's request for the group key: their proof and the words they entered, sealed to their own key,
// under the public key now on their record. The same proof leaves a waiting request as it is. A new one
// replaces it.
export async function askForGroupKey(
  pool: Pool,
  initiativeId: string,
  participantId: string,
  ask: { proof: string; wordsLocked: string },
): Promise<'asked' | 'no_public_key'> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: me } = await client.query<{ public_key: string | null }>(
      'select public_key from participants where id = $1 and initiative_id = $2 for update',
      [participantId, initiativeId],
    );
    if (!me[0]?.public_key) {
      await client.query('rollback');
      return 'no_public_key';
    }
    const { rows: same } = await client.query(
      `select 1 from group_key_requests
        where participant_id = $1 and status = 'waiting' and public_key = $2 and proof = $3`,
      [participantId, me[0].public_key, ask.proof],
    );
    if (same.length > 0) {
      await client.query('commit');
      return 'asked';
    }
    await client.query(`delete from group_key_requests where participant_id = $1 and status = 'waiting'`, [participantId]);
    await client.query(
      'insert into group_key_requests (initiative_id, participant_id, public_key, proof, words_locked) values ($1, $2, $3, $4, $5)',
      [initiativeId, participantId, me[0].public_key, ask.proof, ask.wordsLocked],
    );
    await client.query('commit');
    return 'asked';
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export interface WaitingRequest {
  id: string;
  publicKey: string;
  proof: string;
  lacks: number[];
}

// Once a request has five answers it is listed to members' apps only after it is ten minutes old.
export const ANSWER_LIMIT = 5;
export const ANSWER_PAUSE = '10 minutes';
export const ANSWERS_SHOWN = 50;

// The requests a member's app may answer: made before the last one-minute step, under the key on the
// asker's record, from someone else, lacking an epoch the caller holds, and not refused by the caller or
// answered by them with every such epoch. At most fifty, oldest first.
export async function waitingRequests(
  db: Queryable,
  initiativeId: string,
  asOf: Date | null,
  callerParticipantId: string,
): Promise<WaitingRequest[]> {
  const needed = `select mine.epoch from (${OWN_COPIES}) mine
                   where mine.participant_id = $3
                     and not exists (select 1 from (${OWN_COPIES}) theirs where theirs.participant_id = r.participant_id and theirs.epoch = mine.epoch)`;
  const { rows } = await db.query<{ id: string; public_key: string; proof: string; lacks: number[] }>(
    `select r.id, r.public_key, r.proof, array(${needed} order by mine.epoch) as lacks
       from group_key_requests r join participants p on p.id = r.participant_id
      where r.initiative_id = $1 and r.status = 'waiting' and r.public_key = p.public_key
        and r.participant_id <> $3
        and ($2::timestamptz is null or r.created_at <= $2::timestamptz)
        and exists (${needed})
        and ((select count(*) from group_key_answers c where c.request_id = r.id) < ${ANSWER_LIMIT}
             or r.created_at <= now() - interval '${ANSWER_PAUSE}')
        and not exists (
          select 1 from group_key_answers a
           where a.request_id = r.id and a.answered_by_participant_id = $3
             and (a.decision = 'refuse' or not exists (
               select 1 from (${needed}) n
                where not exists (select 1 from group_key_hand_overs h where h.answer_id = a.id and h.epoch = n.epoch))))
      order by r.created_at
      limit 50`,
    [initiativeId, asOf, callerParticipantId],
  );
  return rows.map((r) => ({ id: r.id, publicKey: r.public_key, proof: r.proof, lacks: r.lacks }));
}

export type AnswerOutcome = 'granted' | 'partial' | 'refused' | 'not_found' | 'incomplete';

// A member's app answers a request once: a refusal, or copies covering every epoch it holds that the asker
// lacks, sent whole or in parts. A later grant from the same app adds to the earlier one. No answer closes
// the request, which stays open until the asker's app keeps a copy.
export async function answerRequest(
  pool: Pool,
  initiativeId: string,
  requestId: string,
  granterParticipantId: string,
  asOf: Date | null,
  answer: { decision: 'grant'; grants: Array<{ epoch: number; sealedKey: string }>; more?: boolean } | { decision: 'refuse' },
): Promise<AnswerOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: found } = await client.query<{ participant_id: string; public_key: string }>(
      `select r.participant_id, r.public_key
         from group_key_requests r join participants p on p.id = r.participant_id
        where r.id = $1 and r.initiative_id = $2 and r.status = 'waiting' and r.public_key = p.public_key
          and r.participant_id <> $3
          and ($4::timestamptz is null or r.created_at <= $4::timestamptz)
        for update of r`,
      [requestId, initiativeId, granterParticipantId, asOf],
    );
    const request = found[0];
    if (!request) {
      await client.query('rollback');
      return 'not_found';
    }
    const { rows: earlier } = await client.query<{ id: string; decision: 'grant' | 'refuse'; epochs: number[] }>(
      `select a.id, a.decision, coalesce(array_agg(h.epoch) filter (where h.epoch is not null), '{}') as epochs
         from group_key_answers a left join group_key_hand_overs h on h.answer_id = a.id
        where a.request_id = $1 and a.answered_by_participant_id = $2
        group by a.id, a.decision`,
      [requestId, granterParticipantId],
    );
    const before = earlier[0];
    const own = await ownEpochs(client, initiativeId, granterParticipantId);
    const theirs = new Set(await ownEpochs(client, initiativeId, request.participant_id));
    const needed = own.filter((e) => !theirs.has(e));
    if (before && (before.decision === 'refuse' || answer.decision === 'refuse' || needed.every((e) => before.epochs.includes(e)))) {
      await client.query('rollback');
      return 'not_found';
    }
    if (answer.decision === 'grant') {
      const { rows: epochs } = await client.query<{ epoch: number }>('select epoch from group_key_epochs where initiative_id = $1', [initiativeId]);
      const exists = new Set(epochs.map((e) => e.epoch));
      const given = new Set(answer.grants.map((g) => g.epoch));
      const handed = new Set([...(before?.epochs ?? []), ...given]);
      if (
        needed.length === 0
        || given.size !== answer.grants.length
        || [...given].some((e) => !exists.has(e))
        || (answer.more !== true && needed.some((e) => !handed.has(e)))
      ) {
        await client.query('rollback');
        return 'incomplete';
      }
    }
    const carried = new Map<number, string>();
    if (before) {
      if (answer.decision === 'grant') {
        const { rows: earlierCopies } = await client.query<{ epoch: number; sealed_key: string }>(
          'select epoch, sealed_key from group_key_hand_overs where answer_id = $1',
          [before.id],
        );
        for (const c of earlierCopies) carried.set(c.epoch, c.sealed_key);
      }
      await client.query('delete from group_key_answers where id = $1', [before.id]);
    }
    const { rows: made } = await client.query<{ id: string }>(
      `insert into group_key_answers (initiative_id, request_id, answered_by_participant_id, decision)
       values ($1, $2, $3, $4) returning id`,
      [initiativeId, requestId, granterParticipantId, answer.decision],
    );
    if (answer.decision === 'grant') {
      for (const grant of answer.grants) carried.set(grant.epoch, grant.sealedKey);
      for (const [epoch, sealedKey] of [...carried].sort((a, b) => a[0] - b[0])) {
        await client.query(
          'insert into group_key_hand_overs (answer_id, initiative_id, epoch, sealed_key) values ($1, $2, $3, $4)',
          [made[0]!.id, initiativeId, epoch, sealedKey],
        );
      }
    }
    await client.query('commit');
    return answer.decision === 'grant' ? (answer.more === true ? 'partial' : 'granted') : 'refused';
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function hasAdvanceRequest(db: Queryable, participantId: string): Promise<boolean> {
  const { rows } = await db.query(
    `select 1 from group_key_advance_requests a join participants p on p.id = a.participant_id
      where a.participant_id = $1 and a.public_key = p.public_key`,
    [participantId],
  );
  return rows.length > 0;
}

export type AdvanceRequestOutcome = 'stored' | 'no_public_key' | 'no_standing';

// A request made in advance for the next epoch, by a member's app that holds an epoch: the invite words
// proof, under the public key now on their record. One per member, the newest kept, with no time stored.
export async function storeAdvanceRequest(pool: Pool, initiativeId: string, participantId: string, proof: string): Promise<AdvanceRequestOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: me } = await client.query<{ public_key: string | null }>(
      'select public_key from participants where id = $1 and initiative_id = $2 for share',
      [participantId, initiativeId],
    );
    if (!me[0]?.public_key) {
      await client.query('rollback');
      return 'no_public_key';
    }
    if (!(await hasStanding(client, initiativeId, participantId))) {
      await client.query('rollback');
      return 'no_standing';
    }
    await client.query(
      `insert into group_key_advance_requests (initiative_id, participant_id, public_key, proof) values ($1, $2, $3, $4)
       on conflict (participant_id) do update set public_key = excluded.public_key, proof = excluded.proof`,
      [initiativeId, participantId, me[0].public_key, proof],
    );
    await client.query('commit');
    return 'stored';
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// The other members' requests made in advance, by handle, for the app about to renew the key: only those
// under the key now on each record, of members who can still sign in.
export async function advanceRequestsForRenewal(
  db: Queryable,
  initiativeId: string,
  callerParticipantId: string,
): Promise<Array<{ handle: string; publicKey: string; proof: string }>> {
  const { rows } = await db.query<{ handle: string; public_key: string; proof: string }>(
    `select p.handle, p.public_key, a.proof
       from group_key_advance_requests a join participants p on p.id = a.participant_id
      where a.initiative_id = $1 and a.public_key = p.public_key and p.id <> $2
        and (p.password_hash is not null
             or exists (select 1 from organizer_credentials oc where oc.participant_id = p.id and oc.revoked_at is null))
      order by p.handle`,
    [initiativeId, callerParticipantId],
  );
  return rows.map((r) => ({ handle: r.handle, publicKey: r.public_key, proof: r.proof }));
}

// The copies a renewal left for this member, under the key now on their record, until their app keeps its
// own.
export async function myRenewalCopies(db: Queryable, initiativeId: string, participantId: string): Promise<Array<{ epoch: number; sealedKey: string }>> {
  const { rows } = await db.query<{ epoch: number; sealed_key: string }>(
    `select c.epoch, c.sealed_key
       from group_key_renewal_copies c join participants p on p.id = c.participant_id
      where c.initiative_id = $1 and c.participant_id = $2 and c.public_key = p.public_key
      order by c.epoch`,
    [initiativeId, participantId],
  );
  return rows.map((r) => ({ epoch: r.epoch, sealedKey: r.sealed_key }));
}
