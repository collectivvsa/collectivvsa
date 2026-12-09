// The server side of the Verified chat's own key. The organizing team's copies are in tables. A verified
// member's copies, copies left for them and requests are inside their organizing record, encrypted under
// the content key, so no table lists who was verified. The server cannot open any copy.
import type { Pool, PoolClient } from 'pg';
import { firstPerHandle } from '../lib/firstPerHandle.js';
import { decodeOrganizingMeta, isVerifiedMeta, type NoShortcutsKeyManager, type OrganizingMeta, type VerifiedKeyMaterial } from '../noShortcuts/common.js';

type Queryable = Pool | PoolClient;

const LEAD = `(p.is_organizer or p.co_organizer_state = 'accepted')`;
// Holding this key means an own copy under the public key now on the record of the organizer or an
// accepted co-organizer who can still sign in. A live epoch is one such a person holds.
const OWN_LEAD_COPIES = `
  select g.participant_id, g.epoch
    from verified_key_lead_grants g join participants p on p.id = g.participant_id
   where g.initiative_id = $1 and g.public_key = p.public_key and ${LEAD}
     and (p.password_hash is not null
          or exists (select 1 from organizer_credentials oc where oc.participant_id = p.id and oc.revoked_at is null))`;

export async function verifiedEpochs(db: Queryable, initiativeId: string): Promise<number[]> {
  const { rows } = await db.query<{ epoch: number }>('select epoch from verified_key_epochs where initiative_id = $1 order by epoch', [initiativeId]);
  return rows.map((r) => r.epoch);
}

export async function liveVerifiedEpochs(db: Queryable, initiativeId: string): Promise<number[]> {
  const { rows } = await db.query<{ epoch: number }>(`select distinct epoch from (${OWN_LEAD_COPIES}) o order by epoch`, [initiativeId]);
  return rows.map((r) => r.epoch);
}

export async function ownLeadVerifiedEpochs(db: Queryable, initiativeId: string, participantId: string): Promise<number[]> {
  const { rows } = await db.query<{ epoch: number }>(`select epoch from (${OWN_LEAD_COPIES}) o where o.participant_id = $2 order by epoch`, [
    initiativeId,
    participantId,
  ]);
  return rows.map((r) => r.epoch);
}

export async function holdsNewestLiveVerifiedEpoch(db: Queryable, initiativeId: string, participantId: string): Promise<boolean> {
  const [live, own] = await Promise.all([liveVerifiedEpochs(db, initiativeId), ownLeadVerifiedEpochs(db, initiativeId, participantId)]);
  const newest = live.at(-1);
  return newest !== undefined && own.includes(newest);
}

export async function leadVerifiedGrants(db: Queryable, initiativeId: string, participantId: string): Promise<Array<{ epoch: number; sealedKey: string }>> {
  const { rows } = await db.query<{ epoch: number; sealed_key: string }>(
    `select g.epoch, g.sealed_key from verified_key_lead_grants g join participants p on p.id = g.participant_id
      where g.initiative_id = $1 and g.participant_id = $2 and g.public_key = p.public_key and ${LEAD} order by g.epoch`,
    [initiativeId, participantId],
  );
  return rows.map((r) => ({ epoch: r.epoch, sealedKey: r.sealed_key }));
}

export async function leadVerifiedHandOvers(db: Queryable, initiativeId: string, participantId: string): Promise<Array<{ epoch: number; sealedKey: string }>> {
  const { rows } = await db.query<{ epoch: number; sealed_key: string }>(
    `select h.epoch, h.sealed_key from verified_key_lead_hand_overs h join participants p on p.id = h.to_participant_id
      where h.initiative_id = $1 and h.to_participant_id = $2 and h.to_public_key = p.public_key and ${LEAD} order by h.epoch`,
    [initiativeId, participantId],
  );
  return rows.map((r) => ({ epoch: r.epoch, sealedKey: r.sealed_key }));
}

// Due from the time set on the newest epoch, read as of the member lists' boundary, or at once when the
// newest epoch is held by no one on the organizing team who can sign in while an older one still is.
export async function verifiedRenewalDue(db: Queryable, initiativeId: string, asOf: Date | null): Promise<boolean> {
  const { rows } = await db.query(
    `select 1 from verified_key_epochs
      where initiative_id = $1 and epoch = (select max(epoch) from verified_key_epochs where initiative_id = $1)
        and renew_due_at <= coalesce($2::timestamptz, now())`,
    [initiativeId, asOf],
  );
  return rows.length > 0 || (await newestVerifiedEpochLost(db, initiativeId));
}

export async function newestVerifiedEpochLost(db: Queryable, initiativeId: string): Promise<boolean> {
  const { rows } = await db.query<{ newest: number | null }>('select max(epoch) as newest from verified_key_epochs where initiative_id = $1', [initiativeId]);
  const newest = rows[0]?.newest ?? null;
  const live = await liveVerifiedEpochs(db, initiativeId);
  return newest !== null && live.length > 0 && !live.includes(newest);
}

// A verified member's material counts only when it was written for the public key now on their record.
export function currentMaterial(meta: OrganizingMeta, publicKey: string | null): VerifiedKeyMaterial | null {
  return publicKey && meta.verifiedKey && meta.verifiedKey.publicKey === publicKey ? meta.verifiedKey : null;
}

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T | 'rollback'>): Promise<T | 'rollback'> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await work(client);
    await client.query(result === 'rollback' ? 'rollback' : 'commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export type MadeOutcome = 'made' | 'not_a_lead' | 'exists' | 'none' | 'held' | 'not_next' | 'not_due' | 'no_standing' | 'no_public_key';

// The chat's first key, by the organizer or a co-organizer, stored once with the maker's own copy.
export async function createFirstVerifiedEpoch(pool: Pool, initiativeId: string, participantId: string, sealedKey: string): Promise<MadeOutcome> {
  const result = await inTransaction<MadeOutcome>(pool, async (client) => {
    const { rows: me } = await client.query<{ public_key: string | null; lead: boolean }>(
      `select p.public_key, ${LEAD} as lead from participants p where p.id = $1 and p.initiative_id = $2 for share`,
      [participantId, initiativeId],
    );
    if (!me[0]?.lead) return 'rollback';
    if (!me[0].public_key) return 'rollback';
    const { rows: made } = await client.query(
      'insert into verified_key_epochs (initiative_id, epoch) values ($1, 1) on conflict (initiative_id, epoch) do nothing returning epoch',
      [initiativeId],
    );
    if (!made[0]) return 'rollback';
    await client.query('insert into verified_key_lead_grants (initiative_id, epoch, participant_id, public_key, sealed_key) values ($1, 1, $2, $3, $4)', [
      initiativeId,
      participantId,
      me[0].public_key,
      sealedKey,
    ]);
    return 'made';
  });
  if (result === 'made') return 'made';
  const { rows } = await pool.query<{ public_key: string | null; lead: boolean }>(
    `select p.public_key, ${LEAD} as lead from participants p where p.id = $1 and p.initiative_id = $2`,
    [participantId, initiativeId],
  );
  return !rows[0]?.lead ? 'not_a_lead' : !rows[0].public_key ? 'no_public_key' : 'exists';
}

// The next epoch, by an app on the organizing team holding the newest live one, once due, only as the
// epoch right after the newest. Stored with the maker's own copy and copies for the others on the team who
// asked in advance.
export async function makeNextVerifiedEpoch(
  pool: Pool,
  initiativeId: string,
  participantId: string,
  asOf: Date | null,
  next: { epoch: number; sealedKey: string },
  leadCopies: ReadonlyArray<{ handle: string; sealedKey: string }> = [],
): Promise<MadeOutcome> {
  let outcome: MadeOutcome = 'made';
  const result = await inTransaction<MadeOutcome>(pool, async (client) => {
    const { rows: latest } = await client.query<{ epoch: number; due: boolean }>(
      `select epoch, coalesce(renew_due_at <= coalesce($2::timestamptz, now()), false) as due
         from verified_key_epochs where initiative_id = $1 order by epoch desc limit 1 for update`,
      [initiativeId, asOf],
    );
    await client.query('select 1 from participants where id = $1 and initiative_id = $2 for share', [participantId, initiativeId]);
    outcome = !(await holdsNewestLiveVerifiedEpoch(client, initiativeId, participantId))
      ? 'no_standing'
      : !latest[0] || next.epoch !== latest[0].epoch + 1
        ? 'not_next'
        : !latest[0].due && !(await newestVerifiedEpochLost(client, initiativeId)) ? 'not_due' : 'made';
    if (outcome !== 'made') return 'rollback';
    await client.query('insert into verified_key_epochs (initiative_id, epoch) values ($1, $2)', [initiativeId, next.epoch]);
    await client.query(
      `insert into verified_key_lead_grants (initiative_id, epoch, participant_id, public_key, sealed_key)
       select $1, $2, id, public_key, $4 from participants where id = $3`,
      [initiativeId, next.epoch, participantId, next.sealedKey],
    );
    if (leadCopies.length > 0) {
      const kept = firstPerHandle(leadCopies);
      await client.query(
        `insert into verified_key_lead_hand_overs (initiative_id, epoch, to_participant_id, to_public_key, sealed_key)
         select $1, $2, p.id, p.public_key, c.sealed_key
           from unnest($3::text[], $4::text[]) as c(handle, sealed_key)
           join participants p on p.initiative_id = $1 and p.handle = c.handle and p.id <> $5 and ${LEAD}
           join verified_key_lead_advance_requests a on a.participant_id = p.id and a.public_key = p.public_key
         on conflict do nothing`,
        [initiativeId, next.epoch, kept.map((c) => c.handle), kept.map((c) => c.sealedKey), participantId],
      );
    }
    await client.query('update verified_key_epochs set renew_due_at = null where initiative_id = $1 and epoch = $2', [initiativeId, latest[0]!.epoch]);
    return 'made';
  });
  return result === 'rollback' ? outcome : 'made';
}

// Someone on the organizing team keeps their own copies, each for an epoch left for them or already held.
// The copies left for those epochs are then deleted, and their request once the newest epoch is kept.
export async function storeLeadVerifiedCopies(
  pool: Pool,
  initiativeId: string,
  participantId: string,
  publicKey: string,
  copies: Array<{ epoch: number; sealedKey: string }>,
): Promise<'stored' | 'no_copy'> {
  const result = await inTransaction<'stored'>(pool, async (client) => {
    await client.query('select epoch from verified_key_epochs where initiative_id = $1 order by epoch desc limit 1 for share', [initiativeId]);
    const left = (await leadVerifiedHandOvers(client, initiativeId, participantId)).map((h) => h.epoch);
    const held = (await leadVerifiedGrants(client, initiativeId, participantId)).map((g) => g.epoch);
    if (copies.some((c) => !left.includes(c.epoch) && !held.includes(c.epoch))) return 'rollback';
    for (const copy of copies) {
      await client.query(
        `insert into verified_key_lead_grants (initiative_id, epoch, participant_id, public_key, sealed_key) values ($1, $2, $3, $4, $5)
         on conflict (initiative_id, epoch, participant_id) do update set public_key = excluded.public_key, sealed_key = excluded.sealed_key, granted_at = now()`,
        [initiativeId, copy.epoch, participantId, publicKey, copy.sealedKey],
      );
      await client.query('delete from verified_key_lead_hand_overs where initiative_id = $1 and epoch = $2 and to_participant_id = $3', [initiativeId, copy.epoch, participantId]);
    }
    const newestEpoch = (await verifiedEpochs(client, initiativeId)).at(-1);
    if (newestEpoch !== undefined && copies.some((c) => c.epoch === newestEpoch)) {
      await client.query('delete from verified_key_lead_requests where initiative_id = $1 and participant_id = $2', [initiativeId, participantId]);
    }
    return 'stored';
  });
  return result === 'rollback' ? 'no_copy' : 'stored';
}

// A fresh key, by someone on the organizing team, only while no one on it who can sign in holds any epoch.
// The team's copies and hand-overs of older epochs and every team advance request are deleted. Verified
// members' records are not changed.
export async function restartVerifiedKey(pool: Pool, initiativeId: string, participantId: string, next: { epoch: number; sealedKey: string }): Promise<MadeOutcome> {
  let outcome: MadeOutcome = 'made';
  const result = await inTransaction<MadeOutcome>(pool, async (client) => {
    const { rows: latest } = await client.query<{ epoch: number }>(
      'select epoch from verified_key_epochs where initiative_id = $1 order by epoch desc limit 1 for update',
      [initiativeId],
    );
    const { rows: me } = await client.query<{ public_key: string | null; lead: boolean }>(
      `select p.public_key, ${LEAD} as lead from participants p where p.id = $1 and p.initiative_id = $2 for share`,
      [participantId, initiativeId],
    );
    outcome = !me[0]?.lead
      ? 'not_a_lead'
      : !latest[0]
        ? 'none'
        : (await liveVerifiedEpochs(client, initiativeId)).length > 0
          ? 'held'
          : next.epoch !== latest[0].epoch + 1 ? 'not_next' : !me[0].public_key ? 'no_public_key' : 'made';
    if (outcome !== 'made') return 'rollback';
    await client.query('insert into verified_key_epochs (initiative_id, epoch) values ($1, $2)', [initiativeId, next.epoch]);
    await client.query('insert into verified_key_lead_grants (initiative_id, epoch, participant_id, public_key, sealed_key) values ($1, $2, $3, $4, $5)', [
      initiativeId,
      next.epoch,
      participantId,
      me[0]!.public_key,
      next.sealedKey,
    ]);
    await client.query('update verified_key_epochs set renew_due_at = null where initiative_id = $1 and epoch = $2', [initiativeId, latest[0]!.epoch]);
    await client.query('delete from verified_key_lead_grants where initiative_id = $1 and epoch < $2', [initiativeId, next.epoch]);
    await client.query('delete from verified_key_lead_hand_overs where initiative_id = $1 and epoch < $2', [initiativeId, next.epoch]);
    await client.query('delete from verified_key_lead_advance_requests where initiative_id = $1', [initiativeId]);
    return 'made';
  });
  return result === 'rollback' ? outcome : 'made';
}

// The organizing team's requests: a public key with a proof under a room key epoch, which the answering
// app checks. Listed only under the key now on the asker's record, while they are on the team, made before
// the boundary, and while they hold neither the given epoch nor a copy of it left for them.
export async function waitingLeadRequests(
  db: Queryable,
  initiativeId: string,
  epoch: number,
  asOf: Date | null,
): Promise<Array<{ handle: string; publicKey: string; roomEpoch: number; proof: string }>> {
  const { rows } = await db.query<{ handle: string; public_key: string; room_epoch: number; proof: string }>(
    `select p.handle, p.public_key, r.room_epoch, r.proof
       from verified_key_lead_requests r join participants p on p.id = r.participant_id
      where r.initiative_id = $1 and r.public_key = p.public_key and ${LEAD}
        and r.created_at <= coalesce($3::timestamptz, now())
        and not exists (select 1 from verified_key_lead_grants g where g.initiative_id = $1 and g.epoch = $2 and g.participant_id = p.id and g.public_key = p.public_key)
        and not exists (select 1 from verified_key_lead_hand_overs h where h.initiative_id = $1 and h.epoch = $2 and h.to_participant_id = p.id and h.to_public_key = p.public_key)
      order by p.handle`,
    [initiativeId, epoch, asOf],
  );
  return rows.map((r) => ({ handle: r.handle, publicKey: r.public_key, roomEpoch: r.room_epoch, proof: r.proof }));
}

export async function ownLeadRequest(db: Queryable, initiativeId: string, participantId: string): Promise<{ roomEpoch: number; createdAt: Date } | null> {
  const { rows } = await db.query<{ room_epoch: number; created_at: Date }>(
    `select r.room_epoch, r.created_at from verified_key_lead_requests r join participants p on p.id = r.participant_id
      where r.initiative_id = $1 and r.participant_id = $2 and r.public_key = p.public_key`,
    [initiativeId, participantId],
  );
  return rows[0] ? { roomEpoch: rows[0].room_epoch, createdAt: rows[0].created_at } : null;
}

// Verified members' requests, read by decrypting each member's organizing record: only one under the key
// now on their record, made before the boundary, from a member still marked verified, and still lacking a
// live epoch newer than the one its proof is made under.
export async function waitingVerifiedRequests(
  db: Queryable,
  km: Pick<NoShortcutsKeyManager, 'unwrapDek'>,
  initiativeId: string,
  dekRef: string,
  asOf: Date | null,
  live: readonly number[],
): Promise<Array<{ handle: string; publicKey: string; proofEpoch: number; proof: string }>> {
  const { rows } = await db.query<{ handle: string; public_key: string; organizing_meta_enc: Buffer }>(
    `select p.handle, p.public_key, p.organizing_meta_enc from participants p
      where p.initiative_id = $1 and not ${LEAD} and p.public_key is not null and p.organizing_meta_enc is not null`,
    [initiativeId],
  );
  const cutoff = asOf ?? new Date();
  const out: Array<{ handle: string; publicKey: string; proofEpoch: number; proof: string }> = [];
  for (const row of rows) {
    let meta: OrganizingMeta;
    try {
      meta = await decodeOrganizingMeta(km, dekRef, row.organizing_meta_enc);
    } catch {
      continue;
    }
    const material = currentMaterial(meta, row.public_key);
    if (!isVerifiedMeta(meta) || !material?.request || new Date(material.request.at) > cutoff) continue;
    const proofEpoch = material.request.proofEpoch;
    const has = new Set([...material.copies, ...material.handOvers].map((c) => c.epoch));
    if (live.filter((e) => e > proofEpoch).every((e) => has.has(e))) continue;
    out.push({ handle: row.handle, publicKey: row.public_key, proofEpoch, proof: material.request.proof });
  }
  return out;
}

// Makes the newest epoch due at once, never moving an earlier due time later.
export async function makeVerifiedRenewalDue(db: Queryable, initiativeId: string): Promise<void> {
  await db.query(
    `update verified_key_epochs e set renew_due_at = least(coalesce(e.renew_due_at, 'infinity'::timestamptz), now())
      where e.initiative_id = $1 and e.epoch = (select max(m.epoch) from verified_key_epochs m where m.initiative_id = $1)`,
    [initiativeId],
  );
}

export async function leadVerifiedAdvanceRequest(db: Queryable, initiativeId: string, participantId: string): Promise<{ roomEpoch: number } | null> {
  const { rows } = await db.query<{ room_epoch: number }>(
    `select a.room_epoch from verified_key_lead_advance_requests a join participants p on p.id = a.participant_id
      where a.initiative_id = $1 and a.participant_id = $2 and a.public_key = p.public_key and ${LEAD}`,
    [initiativeId, participantId],
  );
  return rows[0] ? { roomEpoch: rows[0].room_epoch } : null;
}

// An advance request from someone on the organizing team, with its proof under a room key epoch they hold
// now. One per person, the newest kept, with no time stored.
export async function storeLeadVerifiedAdvanceRequest(
  pool: Pool,
  initiativeId: string,
  participantId: string,
  ask: { roomEpoch: number; proof: string },
  roomEpochsHeld: (client: PoolClient) => Promise<number[]>,
): Promise<'stored' | 'not_a_lead' | 'not_held'> {
  let outcome: 'stored' | 'not_a_lead' | 'not_held' = 'stored';
  const result = await inTransaction<'stored'>(pool, async (client) => {
    const { rows: me } = await client.query<{ public_key: string | null; lead: boolean }>(
      `select p.public_key, ${LEAD} as lead from participants p where p.id = $1 and p.initiative_id = $2 for share`,
      [participantId, initiativeId],
    );
    outcome = !me[0]?.lead || !me[0].public_key ? 'not_a_lead' : !(await roomEpochsHeld(client)).includes(ask.roomEpoch) ? 'not_held' : 'stored';
    if (outcome !== 'stored') return 'rollback';
    await client.query(
      `insert into verified_key_lead_advance_requests (initiative_id, participant_id, public_key, room_epoch, proof) values ($1, $2, $3, $4, $5)
       on conflict (participant_id) do update set public_key = excluded.public_key, room_epoch = excluded.room_epoch, proof = excluded.proof`,
      [initiativeId, participantId, me[0]!.public_key, ask.roomEpoch, ask.proof],
    );
    return 'stored';
  });
  return result === 'rollback' ? outcome : 'stored';
}

// Advance requests from the rest of the team, for the app about to renew: under their current key, from
// people who can still sign in.
export async function leadVerifiedAdvanceRequestsForRenewal(
  db: Queryable,
  initiativeId: string,
  callerId: string,
): Promise<Array<{ handle: string; publicKey: string; roomEpoch: number; proof: string }>> {
  const { rows } = await db.query<{ handle: string; public_key: string; room_epoch: number; proof: string }>(
    `select p.handle, p.public_key, a.room_epoch, a.proof
       from verified_key_lead_advance_requests a join participants p on p.id = a.participant_id
      where a.initiative_id = $1 and a.public_key = p.public_key and p.id <> $2 and ${LEAD}
        and (p.password_hash is not null
             or exists (select 1 from organizer_credentials oc where oc.participant_id = p.id and oc.revoked_at is null))
      order by p.handle`,
    [initiativeId, callerId],
  );
  return rows.map((r) => ({ handle: r.handle, publicKey: r.public_key, roomEpoch: r.room_epoch, proof: r.proof }));
}

// Verified members' advance requests, read from their encrypted records: each under the key now on their
// record, from a member still marked verified.
export async function memberVerifiedAdvanceRequests(
  db: Queryable,
  km: Pick<NoShortcutsKeyManager, 'unwrapDek'>,
  initiativeId: string,
  dekRef: string,
): Promise<Array<{ handle: string; publicKey: string; proofEpoch: number; proof: string }>> {
  const { rows } = await db.query<{ handle: string; public_key: string; organizing_meta_enc: Buffer }>(
    `select p.handle, p.public_key, p.organizing_meta_enc from participants p
      where p.initiative_id = $1 and not ${LEAD} and p.public_key is not null and p.organizing_meta_enc is not null
      order by p.handle`,
    [initiativeId],
  );
  const out: Array<{ handle: string; publicKey: string; proofEpoch: number; proof: string }> = [];
  for (const row of rows) {
    let meta: OrganizingMeta;
    try {
      meta = await decodeOrganizingMeta(km, dekRef, row.organizing_meta_enc);
    } catch {
      continue;
    }
    const advance = currentMaterial(meta, row.public_key)?.advance;
    if (!isVerifiedMeta(meta) || !advance) continue;
    out.push({ handle: row.handle, publicKey: row.public_key, proofEpoch: advance.proofEpoch, proof: advance.proof });
  }
  return out;
}

// A renewed key's copies, written into the records of verified members who asked in advance, each only
// under the key they asked with. Each record is encrypted again under the content key.
export async function leaveRenewalCopiesForMembers(
  client: PoolClient,
  km: NoShortcutsKeyManager,
  initiativeId: string,
  dekRef: string,
  epoch: number,
  copies: ReadonlyArray<{ handle: string; sealedKey: string }>,
): Promise<number> {
  if (copies.length === 0) return 0;
  const byHandle = new Map(firstPerHandle(copies).map((c) => [c.handle, c.sealedKey]));
  const { rows } = await client.query<{ id: string; handle: string; public_key: string; organizing_meta_enc: Buffer | null }>(
    `select p.id, p.handle, p.public_key, p.organizing_meta_enc from participants p
      where p.initiative_id = $1 and p.handle = any($2::text[]) and not ${LEAD} and p.public_key is not null
      for update of p`,
    [initiativeId, [...byHandle.keys()]],
  );
  let left = 0;
  for (const row of rows) {
    let meta: OrganizingMeta;
    try {
      meta = await decodeOrganizingMeta(km, dekRef, row.organizing_meta_enc);
    } catch {
      continue;
    }
    const material = currentMaterial(meta, row.public_key);
    if (!isVerifiedMeta(meta) || !material?.advance) continue;
    const handOvers = [...material.handOvers.filter((h) => h.epoch !== epoch), { epoch, sealedKey: byHandle.get(row.handle)! }].sort((a, b) => a.epoch - b.epoch);
    const wrapped = await km.wrapDek(dekRef, JSON.stringify({ ...meta, verifiedKey: { ...material, handOvers } }));
    await client.query('update participants set organizing_meta_enc = $2 where id = $1', [row.id, wrapped]);
    left += 1;
  }
  return left;
}
