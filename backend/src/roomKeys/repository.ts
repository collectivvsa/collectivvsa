// The server side of the organizers' room key. It stores only sealed copies: each organizer's own, and
// copies one organizer's app left for another after the two compared words. Only the organizer and
// accepted co-organizers hold or read a copy.
import type { Pool, PoolClient } from 'pg';
import { firstPerHandle } from '../lib/firstPerHandle.js';

type Queryable = Pool | PoolClient;

const LEAD = `(p.is_organizer or p.co_organizer_state = 'accepted')`;

// Holding the room key means an own copy under the public key now on the record of the organizer or an
// accepted co-organizer who can still sign in. A live epoch is one such a person holds.
const OWN_ROOM_COPIES = `
  select g.participant_id, g.epoch
    from room_key_grants g join participants p on p.id = g.participant_id
   where g.initiative_id = $1 and g.public_key = p.public_key and ${LEAD}
     and (p.password_hash is not null
          or exists (select 1 from organizer_credentials oc where oc.participant_id = p.id and oc.revoked_at is null))`;

export async function isLeadRow(db: Queryable, initiativeId: string, participantId: string): Promise<boolean> {
  const { rows } = await db.query(`select 1 from participants p where p.id = $1 and p.initiative_id = $2 and ${LEAD}`, [participantId, initiativeId]);
  return rows.length > 0;
}

export async function roomEpochs(db: Queryable, initiativeId: string): Promise<number[]> {
  const { rows } = await db.query<{ epoch: number }>('select epoch from room_key_epochs where initiative_id = $1 order by epoch', [initiativeId]);
  return rows.map((r) => r.epoch);
}

export async function liveRoomEpochs(db: Queryable, initiativeId: string): Promise<number[]> {
  const { rows } = await db.query<{ epoch: number }>(`select distinct epoch from (${OWN_ROOM_COPIES}) o order by epoch`, [initiativeId]);
  return rows.map((r) => r.epoch);
}

export async function ownRoomEpochs(db: Queryable, initiativeId: string, participantId: string): Promise<number[]> {
  const { rows } = await db.query<{ epoch: number }>(`select epoch from (${OWN_ROOM_COPIES}) o where o.participant_id = $2 order by epoch`, [
    initiativeId,
    participantId,
  ]);
  return rows.map((r) => r.epoch);
}

// The other organizers who can sign in, have a public key and hold no live epoch, so an app holding the
// room key can say whom to hand it to. Their handles and names only.
export async function leadsWithoutRoomKey(
  db: Queryable,
  initiativeId: string,
  callerId: string,
): Promise<Array<{ handle: string; username_enc: Buffer | null; username_sealed: Buffer | null; username_hash_enc: Buffer | null; content_dek_ref: string }>> {
  const { rows } = await db.query<{ handle: string; username_enc: Buffer | null; username_sealed: Buffer | null; username_hash_enc: Buffer | null; content_dek_ref: string }>(
    `select p.handle, p.username_enc, p.username_sealed, p.username_hash_enc, i.content_dek_ref
       from participants p join initiatives i on i.id = p.initiative_id
      where p.initiative_id = $1 and p.id <> $2 and ${LEAD} and p.public_key is not null
        and (p.password_hash is not null
             or exists (select 1 from organizer_credentials oc where oc.participant_id = p.id and oc.revoked_at is null))
        and not exists (select 1 from (${OWN_ROOM_COPIES}) o where o.participant_id = p.id)
      order by p.handle`,
    [initiativeId, callerId],
  );
  return rows;
}

export async function myRoomGrants(db: Queryable, initiativeId: string, participantId: string): Promise<Array<{ epoch: number; sealedKey: string }>> {
  const { rows } = await db.query<{ epoch: number; sealed_key: string }>(
    `select g.epoch, g.sealed_key from room_key_grants g join participants p on p.id = g.participant_id
      where g.initiative_id = $1 and g.participant_id = $2 and g.public_key = p.public_key and ${LEAD}
      order by g.epoch`,
    [initiativeId, participantId],
  );
  return rows.map((r) => ({ epoch: r.epoch, sealedKey: r.sealed_key }));
}

// Copies left for this member, under the key now on their record, returned only once they are the
// organizer or an accepted co-organizer, so an invitee receives none before accepting.
export async function myRoomHandOvers(db: Queryable, initiativeId: string, participantId: string): Promise<Array<{ epoch: number; sealedKey: string }>> {
  const { rows } = await db.query<{ epoch: number; sealed_key: string }>(
    `select h.epoch, h.sealed_key from room_key_hand_overs h join participants p on p.id = h.to_participant_id
      where h.initiative_id = $1 and h.to_participant_id = $2 and h.to_public_key = p.public_key and ${LEAD}
      order by h.epoch`,
    [initiativeId, participantId],
  );
  return rows.map((r) => ({ epoch: r.epoch, sealedKey: r.sealed_key }));
}

export type FirstRoomEpochOutcome = 'made' | 'exists' | 'not_a_lead' | 'no_public_key';

// The room's first key, by the organizer or a co-organizer, stored once with the maker's own copy.
export async function createFirstRoomEpoch(pool: Pool, initiativeId: string, participantId: string, sealedKey: string): Promise<FirstRoomEpochOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: me } = await client.query<{ public_key: string | null; lead: boolean }>(
      `select p.public_key, ${LEAD} as lead from participants p where p.id = $1 and p.initiative_id = $2 for share`,
      [participantId, initiativeId],
    );
    const outcome: FirstRoomEpochOutcome | null = !me[0]?.lead ? 'not_a_lead' : !me[0].public_key ? 'no_public_key' : null;
    if (outcome) {
      await client.query('rollback');
      return outcome;
    }
    const { rows: made } = await client.query(
      `insert into room_key_epochs (initiative_id, epoch, created_by_participant_id) values ($1, 1, $2)
       on conflict (initiative_id, epoch) do nothing returning epoch`,
      [initiativeId, participantId],
    );
    if (!made[0]) {
      await client.query('rollback');
      return 'exists';
    }
    await client.query(
      `insert into room_key_grants (initiative_id, epoch, participant_id, public_key, sealed_key) values ($1, 1, $2, $3, $4)`,
      [initiativeId, participantId, me[0]!.public_key, sealedKey],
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

// A member's public key, to seal a copy to and to work out the words both people compare. Only for the
// organizer or an invited or accepted co-organizer, never for an ordinary member or the caller.
export async function handOverTarget(
  db: Queryable,
  initiativeId: string,
  callerId: string,
  handle: string,
): Promise<{ participantId: string; publicKey: string } | null> {
  const { rows } = await db.query<{ id: string; public_key: string | null }>(
    `select p.id, p.public_key from participants p
      where p.initiative_id = $1 and p.handle = $2 and p.id <> $3
        and (${LEAD} or p.co_organizer_state = 'pending')`,
    [initiativeId, handle, callerId],
  );
  const target = rows[0];
  return target?.public_key ? { participantId: target.id, publicKey: target.public_key } : null;
}

export type HandOverOutcome = 'left' | 'no_standing' | 'not_held' | 'no_target';

// A copy one of the organizers' apps leaves for another organizer or an invitee, for epochs it holds,
// sealed to the receiver's key as now on their record. Who left it and when are stored. One per epoch per
// receiver.
export async function leaveRoomHandOver(
  pool: Pool,
  initiativeId: string,
  giverId: string,
  handle: string,
  copies: Array<{ epoch: number; sealedKey: string }>,
): Promise<HandOverOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: target } = await client.query<{ id: string; public_key: string | null }>(
      `select p.id, p.public_key from participants p
        where p.initiative_id = $1 and p.handle = $2 and p.id <> $3 and (${LEAD} or p.co_organizer_state = 'pending')
        for share`,
      [initiativeId, handle, giverId],
    );
    await client.query('select 1 from participants where id = $1 for share', [giverId]);
    const held = await ownRoomEpochs(client, initiativeId, giverId);
    const outcome: HandOverOutcome | null = !(await isLeadRow(client, initiativeId, giverId)) || held.length === 0
      ? 'no_standing'
      : !target[0]?.public_key
        ? 'no_target'
        : copies.some((c) => !held.includes(c.epoch)) ? 'not_held' : null;
    if (outcome) {
      await client.query('rollback');
      return outcome;
    }
    for (const copy of copies) {
      await client.query(
        `insert into room_key_hand_overs (initiative_id, epoch, to_participant_id, to_public_key, from_participant_id, sealed_key)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (initiative_id, epoch, to_participant_id)
         do update set to_public_key = excluded.to_public_key, from_participant_id = excluded.from_participant_id,
                       sealed_key = excluded.sealed_key, created_at = now()`,
        [initiativeId, copy.epoch, target[0]!.id, target[0]!.public_key, giverId, copy.sealedKey],
      );
    }
    await client.query('commit');
    return 'left';
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function holdsNewestLiveRoomEpoch(db: Queryable, initiativeId: string, participantId: string): Promise<boolean> {
  const [live, own] = await Promise.all([liveRoomEpochs(db, initiativeId), ownRoomEpochs(db, initiativeId, participantId)]);
  const newest = live.at(-1);
  return newest !== undefined && own.includes(newest);
}

// Due from the time set when someone stops being one of the organizers, read as of the member lists'
// boundary, or at once when no organizer who can sign in holds the newest epoch while an older one is
// still held.
export async function roomRenewalDue(db: Queryable, initiativeId: string, asOf: Date | null): Promise<boolean> {
  const { rows } = await db.query(
    `select 1 from room_key_epochs
      where initiative_id = $1 and epoch = (select max(epoch) from room_key_epochs where initiative_id = $1)
        and renew_due_at <= coalesce($2::timestamptz, now())`,
    [initiativeId, asOf],
  );
  return rows.length > 0 || (await newestRoomEpochLost(db, initiativeId));
}

export async function newestRoomEpochLost(db: Queryable, initiativeId: string): Promise<boolean> {
  const { rows } = await db.query<{ newest: number | null }>('select max(epoch) as newest from room_key_epochs where initiative_id = $1', [initiativeId]);
  const newest = rows[0]?.newest ?? null;
  const live = await liveRoomEpochs(db, initiativeId);
  return newest !== null && live.length > 0 && !live.includes(newest);
}

export type NextRoomEpochOutcome = 'made' | 'not_next' | 'no_standing' | 'not_due';

// The next epoch, by the app of one of the organizers holding the newest live one, once due, only as the
// epoch right after it, with the maker's own copy and copies for the other organizers who asked in
// advance.
export async function makeNextRoomEpoch(
  pool: Pool,
  initiativeId: string,
  participantId: string,
  asOf: Date | null,
  next: { epoch: number; sealedKey: string },
  copies: ReadonlyArray<{ handle: string; sealedKey: string }> = [],
): Promise<NextRoomEpochOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: latest } = await client.query<{ epoch: number; due: boolean }>(
      `select epoch, coalesce(renew_due_at <= coalesce($2::timestamptz, now()), false) as due
         from room_key_epochs where initiative_id = $1 order by epoch desc limit 1 for update`,
      [initiativeId, asOf],
    );
    await client.query('select 1 from participants where id = $1 and initiative_id = $2 for share', [participantId, initiativeId]);
    const outcome: NextRoomEpochOutcome | null = !(await isLeadRow(client, initiativeId, participantId)) || !(await holdsNewestLiveRoomEpoch(client, initiativeId, participantId))
      ? 'no_standing'
      : !latest[0] || next.epoch !== latest[0].epoch + 1
        ? 'not_next'
        : !latest[0].due && !(await newestRoomEpochLost(client, initiativeId)) ? 'not_due' : null;
    if (outcome) {
      await client.query('rollback');
      return outcome;
    }
    await client.query('insert into room_key_epochs (initiative_id, epoch, created_by_participant_id) values ($1, $2, $3)', [
      initiativeId,
      next.epoch,
      participantId,
    ]);
    await client.query(
      `insert into room_key_grants (initiative_id, epoch, participant_id, public_key, sealed_key)
       select $1, $2, id, public_key, $4 from participants where id = $3`,
      [initiativeId, next.epoch, participantId, next.sealedKey],
    );
    if (copies.length > 0) {
      const kept = firstPerHandle(copies);
      await client.query(
        `insert into room_key_hand_overs (initiative_id, epoch, to_participant_id, to_public_key, from_participant_id, sealed_key)
         select $1, $2, p.id, p.public_key, $5, c.sealed_key
           from unnest($3::text[], $4::text[]) as c(handle, sealed_key)
           join participants p on p.initiative_id = $1 and p.handle = c.handle and p.id <> $5 and ${LEAD}
           join room_key_advance_requests a on a.participant_id = p.id and a.public_key = p.public_key
         on conflict do nothing`,
        [initiativeId, next.epoch, kept.map((c) => c.handle), kept.map((c) => c.sealedKey), participantId],
      );
    }
    await client.query('update room_key_epochs set renew_due_at = null where initiative_id = $1 and epoch = $2', [initiativeId, latest[0]!.epoch]);
    await client.query('commit');
    return 'made';
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export type RoomRestartOutcome = 'made' | 'not_a_lead' | 'none' | 'held' | 'not_next' | 'no_public_key';

// A fresh room key, by one of the organizers, only while no organizer who can sign in holds any epoch.
// Every copy of an older epoch, every copy left for someone and every request is deleted.
export async function restartRoomKey(
  pool: Pool,
  initiativeId: string,
  participantId: string,
  next: { epoch: number; sealedKey: string },
): Promise<RoomRestartOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: latest } = await client.query<{ epoch: number }>(
      'select epoch from room_key_epochs where initiative_id = $1 order by epoch desc limit 1 for update',
      [initiativeId],
    );
    const { rows: me } = await client.query<{ public_key: string | null; lead: boolean }>(
      `select p.public_key, ${LEAD} as lead from participants p where p.id = $1 and p.initiative_id = $2 for share`,
      [participantId, initiativeId],
    );
    const outcome: RoomRestartOutcome | null = !me[0]?.lead
      ? 'not_a_lead'
      : !latest[0]
        ? 'none'
        : (await liveRoomEpochs(client, initiativeId)).length > 0
          ? 'held'
          : next.epoch !== latest[0].epoch + 1 ? 'not_next' : !me[0].public_key ? 'no_public_key' : null;
    if (outcome) {
      await client.query('rollback');
      return outcome;
    }
    await client.query('insert into room_key_epochs (initiative_id, epoch, created_by_participant_id) values ($1, $2, $3)', [
      initiativeId,
      next.epoch,
      participantId,
    ]);
    await client.query('insert into room_key_grants (initiative_id, epoch, participant_id, public_key, sealed_key) values ($1, $2, $3, $4, $5)', [
      initiativeId,
      next.epoch,
      participantId,
      me[0]!.public_key,
      next.sealedKey,
    ]);
    await client.query('update room_key_epochs set renew_due_at = null where initiative_id = $1 and epoch = $2', [initiativeId, latest[0]!.epoch]);
    await client.query('delete from room_key_grants where initiative_id = $1 and epoch < $2', [initiativeId, next.epoch]);
    await client.query('delete from room_key_hand_overs where initiative_id = $1 and epoch < $2', [initiativeId, next.epoch]);
    await client.query('delete from room_key_requests where initiative_id = $1', [initiativeId]);
    await client.query('delete from room_key_advance_requests where initiative_id = $1', [initiativeId]);
    await client.query('commit');
    return 'made';
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export type RoomRequestOutcome = 'asked' | 'not_a_lead' | 'not_held' | 'nothing_missing';

// One of the organizers asks for newer room keys with a proof under an epoch they hold, while they lack a
// live epoch. One request per person, the newest kept, under the key now on their record.
export async function askForRoomKey(
  pool: Pool,
  initiativeId: string,
  participantId: string,
  ask: { proofEpoch: number; proof: string },
): Promise<RoomRequestOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: me } = await client.query<{ public_key: string | null; lead: boolean }>(
      `select p.public_key, ${LEAD} as lead from participants p where p.id = $1 and p.initiative_id = $2 for share`,
      [participantId, initiativeId],
    );
    const held = await ownRoomEpochs(client, initiativeId, participantId);
    const live = await liveRoomEpochs(client, initiativeId);
    const outcome: RoomRequestOutcome | null = !me[0]?.lead || !me[0].public_key
      ? 'not_a_lead'
      : !held.includes(ask.proofEpoch)
        ? 'not_held'
        : live.every((e) => held.includes(e)) ? 'nothing_missing' : null;
    if (outcome) {
      await client.query('rollback');
      return outcome;
    }
    await client.query(
      `insert into room_key_requests (initiative_id, participant_id, public_key, proof_epoch, proof) values ($1, $2, $3, $4, $5)
       on conflict (initiative_id, participant_id)
       do update set public_key = excluded.public_key, proof_epoch = excluded.proof_epoch, proof = excluded.proof, created_at = now()`,
      [initiativeId, participantId, me[0]!.public_key, ask.proofEpoch, ask.proof],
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

export async function myRoomRequest(db: Queryable, initiativeId: string, participantId: string): Promise<{ proofEpoch: number; createdAt: Date } | null> {
  const { rows } = await db.query<{ proof_epoch: number; created_at: Date }>(
    `select r.proof_epoch, r.created_at from room_key_requests r join participants p on p.id = r.participant_id
      where r.initiative_id = $1 and r.participant_id = $2 and r.public_key = p.public_key and ${LEAD}`,
    [initiativeId, participantId],
  );
  return rows[0] ? { proofEpoch: rows[0].proof_epoch, createdAt: rows[0].created_at } : null;
}

// The other organizers' requests, under the key now on their records, made before the member lists'
// boundary. The answering app checks each proof with its own copy of the epoch named.
export async function waitingRoomRequests(
  db: Queryable,
  initiativeId: string,
  asOf: Date | null,
  callerId: string,
): Promise<Array<{ handle: string; publicKey: string; proofEpoch: number; proof: string }>> {
  const { rows } = await db.query<{ handle: string; public_key: string; proof_epoch: number; proof: string }>(
    `select p.handle, r.public_key, r.proof_epoch, r.proof from room_key_requests r join participants p on p.id = r.participant_id
      where r.initiative_id = $1 and r.participant_id <> $2 and r.public_key = p.public_key and ${LEAD}
        and r.created_at <= coalesce($3::timestamptz, now())
      order by r.created_at`,
    [initiativeId, callerId, asOf],
  );
  return rows.map((r) => ({ handle: r.handle, publicKey: r.public_key, proofEpoch: r.proof_epoch, proof: r.proof }));
}

export type StoreRoomCopiesOutcome = 'stored' | 'not_a_lead' | 'no_copy';

// An organizer's own copies, only for epochs left for them or already held. The copies left for those
// epochs are deleted, and their request once they hold the newest epoch.
export async function storeOwnRoomCopies(
  pool: Pool,
  initiativeId: string,
  participantId: string,
  copies: Array<{ epoch: number; sealedKey: string }>,
): Promise<StoreRoomCopiesOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: me } = await client.query<{ public_key: string | null; lead: boolean }>(
      `select p.public_key, ${LEAD} as lead from participants p where p.id = $1 and p.initiative_id = $2 for share`,
      [participantId, initiativeId],
    );
    if (!me[0]?.lead || !me[0].public_key) {
      await client.query('rollback');
      return 'not_a_lead';
    }
    await client.query('select epoch from room_key_epochs where initiative_id = $1 order by epoch desc limit 1 for share', [initiativeId]);
    const left = (await myRoomHandOvers(client, initiativeId, participantId)).map((h) => h.epoch);
    const held = (await myRoomGrants(client, initiativeId, participantId)).map((g) => g.epoch);
    if (copies.some((c) => !left.includes(c.epoch) && !held.includes(c.epoch))) {
      await client.query('rollback');
      return 'no_copy';
    }
    for (const copy of copies) {
      await client.query(
        `insert into room_key_grants (initiative_id, epoch, participant_id, public_key, sealed_key) values ($1, $2, $3, $4, $5)
         on conflict (initiative_id, epoch, participant_id)
         do update set public_key = excluded.public_key, sealed_key = excluded.sealed_key, granted_at = now()`,
        [initiativeId, copy.epoch, participantId, me[0].public_key, copy.sealedKey],
      );
      await client.query('delete from room_key_hand_overs where initiative_id = $1 and epoch = $2 and to_participant_id = $3', [
        initiativeId,
        copy.epoch,
        participantId,
      ]);
    }
    await client.query(
      `delete from room_key_requests r where r.initiative_id = $1 and r.participant_id = $2
          and exists (select 1 from room_key_grants g where g.initiative_id = $1 and g.participant_id = $2
                       and g.epoch = (select max(e.epoch) from room_key_epochs e where e.initiative_id = $1))`,
      [initiativeId, participantId],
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

export async function myRoomAdvanceRequest(db: Queryable, initiativeId: string, participantId: string): Promise<{ proofEpoch: number } | null> {
  const { rows } = await db.query<{ proof_epoch: number }>(
    `select a.proof_epoch from room_key_advance_requests a join participants p on p.id = a.participant_id
      where a.initiative_id = $1 and a.participant_id = $2 and a.public_key = p.public_key and ${LEAD}`,
    [initiativeId, participantId],
  );
  return rows[0] ? { proofEpoch: rows[0].proof_epoch } : null;
}

export type RoomAdvanceOutcome = 'stored' | 'not_a_lead' | 'not_held';

// An advance request for the next room key, with a proof under an epoch the person holds. One per person,
// the newest kept, with no time stored.
export async function storeRoomAdvanceRequest(
  pool: Pool,
  initiativeId: string,
  participantId: string,
  ask: { proofEpoch: number; proof: string },
): Promise<RoomAdvanceOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: me } = await client.query<{ public_key: string | null; lead: boolean }>(
      `select p.public_key, ${LEAD} as lead from participants p where p.id = $1 and p.initiative_id = $2 for share`,
      [participantId, initiativeId],
    );
    const outcome: RoomAdvanceOutcome | null = !me[0]?.lead || !me[0].public_key
      ? 'not_a_lead'
      : !(await ownRoomEpochs(client, initiativeId, participantId)).includes(ask.proofEpoch) ? 'not_held' : null;
    if (outcome) {
      await client.query('rollback');
      return outcome;
    }
    await client.query(
      `insert into room_key_advance_requests (initiative_id, participant_id, public_key, proof_epoch, proof) values ($1, $2, $3, $4, $5)
       on conflict (participant_id) do update set public_key = excluded.public_key, proof_epoch = excluded.proof_epoch, proof = excluded.proof`,
      [initiativeId, participantId, me[0]!.public_key, ask.proofEpoch, ask.proof],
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

export async function roomAdvanceRequestsForRenewal(
  db: Queryable,
  initiativeId: string,
  callerId: string,
): Promise<Array<{ handle: string; publicKey: string; proofEpoch: number; proof: string }>> {
  const { rows } = await db.query<{ handle: string; public_key: string; proof_epoch: number; proof: string }>(
    `select p.handle, p.public_key, a.proof_epoch, a.proof
       from room_key_advance_requests a join participants p on p.id = a.participant_id
      where a.initiative_id = $1 and a.public_key = p.public_key and p.id <> $2 and ${LEAD}
        and (p.password_hash is not null
             or exists (select 1 from organizer_credentials oc where oc.participant_id = p.id and oc.revoked_at is null))
      order by p.handle`,
    [initiativeId, callerId],
  );
  return rows.map((r) => ({ handle: r.handle, publicKey: r.public_key, proofEpoch: r.proof_epoch, proof: r.proof }));
}
