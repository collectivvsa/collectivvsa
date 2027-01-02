// The server side of the team key, to which members' messages to the organizing team are sealed. It stores
// the public halves, the private halves sealed under a room key, a tag and signatures. It checks makers'
// signatures and key confirmations, but cannot open the private halves.
import { createPublicKey, verify } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { liveRoomEpochs, ownRoomEpochs } from '../roomKeys/repository.js';
import { secondHalfSignatureChecks } from '../secondKeys/repository.js';

type Queryable = Pool | PoolClient;
const LEAD = `(p.is_organizer or p.co_organizer_state = 'accepted')`;

export interface TeamEpochRow {
  epoch: number;
  publicKey: string;
  verifyKey: string;
  sealedPrivate: string;
  roomEpoch: number;
  groupEpoch: number;
  groupTag: string;
  signature: string | null;
  makerSignature: string | null;
  renewDueAt: Date | null;
  second: { kemPublicKey: string; signature: string; sealed: string } | null;
}

export async function teamEpochs(db: Queryable, initiativeId: string): Promise<TeamEpochRow[]> {
  const { rows } = await db.query<{
    epoch: number; public_key: string; verify_key: string; sealed_private: string; room_epoch: number; group_epoch: number; group_tag: string;
    signature: string | null; maker_signature: string | null; renew_due_at: Date | null;
    kem_public_key: string | null; kem_signature: string | null; kem_sealed_private: string | null;
  }>('select * from team_key_epochs where initiative_id = $1 order by epoch', [initiativeId]);
  return rows.map((r) => ({
    epoch: r.epoch, publicKey: r.public_key, verifyKey: r.verify_key, sealedPrivate: r.sealed_private, roomEpoch: r.room_epoch,
    groupEpoch: r.group_epoch, groupTag: r.group_tag, signature: r.signature, makerSignature: r.maker_signature, renewDueAt: r.renew_due_at,
    second: r.kem_public_key && r.kem_signature && r.kem_sealed_private
      ? { kemPublicKey: r.kem_public_key, signature: r.kem_signature, sealed: r.kem_sealed_private }
      : null,
  }));
}

// Members' apps lock a message to the team with both kinds of key once everyone on the team has moved, so nobody on it is
// sent something their app cannot open.
export async function everyLeadHasSecondHalf(db: Queryable, initiativeId: string): Promise<boolean> {
  const { rows } = await db.query<{ left: number }>(
    `select count(*)::int as left from participants p
      where p.initiative_id = $1 and (p.is_organizer or p.co_organizer_state = 'accepted')
        and not exists (select 1 from member_second_keys s where s.participant_id = p.id and s.public_key = p.public_key)`,
    [initiativeId],
  );
  return rows[0]?.left === 0;
}

// Added once to an epoch that has none, by an app on the organizing team, signed by that epoch's own key.
export async function addTeamSecondHalf(
  pool: Pool, initiativeId: string, participantId: string, epoch: number, second: { kemPublicKey: string; signature: string; sealed: string },
): Promise<'added' | 'not_a_lead' | 'no_epoch' | 'exists' | 'not_signed'> {
  const { rows } = await pool.query<{ public_key: string | null }>(
    `select (select t.public_key from team_key_epochs t where t.initiative_id = $1 and t.epoch = $2) as public_key
       from participants p where p.id = $3 and p.initiative_id = $1 and (p.is_organizer or p.co_organizer_state = 'accepted')`,
    [initiativeId, epoch, participantId],
  );
  const row = rows[0];
  if (!row) return 'not_a_lead';
  if (!row.public_key) return 'no_epoch';
  if (!secondHalfSignatureChecks(row.public_key, second)) return 'not_signed';
  const { rowCount } = await pool.query(
    `update team_key_epochs t set kem_public_key = $3, kem_signature = $4, kem_sealed_private = $5
      where t.initiative_id = $1 and t.epoch = $2 and t.kem_public_key is null and t.public_key = $6
        and exists (select 1 from participants p where p.id = $7 and p.initiative_id = $1 and (p.is_organizer or p.co_organizer_state = 'accepted'))`,
    [initiativeId, epoch, second.kemPublicKey, second.signature, second.sealed, row.public_key, participantId],
  );
  return rowCount ? 'added' : 'exists';
}

// The people a member's app may take a team key from: the organizer and accepted co-organizers who have a
// signing key, by handle. The app trusts one of them only after the member compared words with that
// person.
export async function teamSigners(db: Queryable, initiativeId: string): Promise<Array<{ handle: string; signPublicKey: string }>> {
  const { rows } = await db.query<{ handle: string; sign_public_key: string }>(
    `select p.handle, p.sign_public_key from participants p
      where p.initiative_id = $1 and ${LEAD} and p.sign_public_key is not null order by p.handle`,
    [initiativeId],
  );
  return rows.map((r) => ({ handle: r.handle, signPublicKey: r.sign_public_key }));
}

export async function ownSigningKey(db: Queryable, participantId: string): Promise<{ publicKey: string; privateLocked: string } | null> {
  const { rows } = await db.query<{ sign_public_key: string | null; sign_private_locked: string | null }>(
    'select sign_public_key, sign_private_locked from participants where id = $1',
    [participantId],
  );
  const r = rows[0];
  return r?.sign_public_key && r.sign_private_locked ? { publicKey: r.sign_public_key, privateLocked: r.sign_private_locked } : null;
}

// Keeps a team member's signing key, made in their app: the public half, and the private half locked under
// their own key. Only while they are on the team, and only over the key their app last saw.
export async function setSigningKey(
  db: Queryable,
  initiativeId: string,
  participantId: string,
  key: { publicKey: string; privateLocked: string; replaces: string | null },
): Promise<'stored' | 'not_a_lead' | 'changed'> {
  const { rowCount } = await db.query(
    `update participants p set sign_public_key = $3, sign_private_locked = $4
      where p.id = $1 and p.initiative_id = $2 and ${LEAD} and p.sign_public_key is not distinct from $5`,
    [participantId, initiativeId, key.publicKey, key.privateLocked, key.replaces],
  );
  if ((rowCount ?? 0) > 0) return 'stored';
  const { rows } = await db.query<{ lead: boolean }>(`select ${LEAD} as lead from participants p where p.id = $1 and p.initiative_id = $2`, [participantId, initiativeId]);
  return rows[0]?.lead ? 'changed' : 'not_a_lead';
}

export function makerSignedText(initiativeId: string, epoch: number, publicKey: string, verifyKey: string): string {
  return `cva team key maker v1|${initiativeId}|${epoch}|${publicKey}|${verifyKey}`;
}

// Checks a team key's maker signature: ECDSA P-256 over SHA-256 by the maker's signing key, over the
// group, the epoch and both public halves.
export function makerSignatureChecks(signPublicKey: string, initiativeId: string, next: Pick<NewTeamEpoch, 'epoch' | 'publicKey' | 'verifyKey' | 'makerSignature'>): boolean {
  try {
    const key = createPublicKey({ key: Buffer.from(signPublicKey, 'base64url'), format: 'der', type: 'spki' });
    return verify('sha256', Buffer.from(makerSignedText(initiativeId, next.epoch, next.publicKey, next.verifyKey)), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(next.makerSignature, 'base64url'));
  } catch {
    return false;
  }
}

export async function newestTeamEpoch(db: Queryable, initiativeId: string): Promise<number | null> {
  const { rows } = await db.query<{ epoch: number | null }>('select max(epoch) as epoch from team_key_epochs where initiative_id = $1', [initiativeId]);
  return rows[0]?.epoch ?? null;
}

export function teamKeyUnopenable(newest: TeamEpochRow | undefined, live: readonly number[]): boolean {
  return newest !== undefined && !live.includes(newest.roomEpoch);
}

// A team key is due for renewal when its mark is set, or when it is sealed under a room key older than the
// newest live one.
export function teamKeyDue(newest: TeamEpochRow | undefined, live: readonly number[], now = new Date()): boolean {
  if (!newest) return false;
  const marked = Boolean(newest.renewDueAt && newest.renewDueAt <= now);
  const behind = live.length > 0 && newest.roomEpoch < Math.max(...live);
  return marked || behind;
}

export type TeamEpochOutcome =
  | 'made' | 'not_a_lead' | 'room_key_not_held' | 'not_next' | 'not_due' | 'room_not_renewed' | 'signature_required' | 'no_group_epoch'
  | 'signing_key_required' | 'bad_maker_signature';

export interface NewTeamEpoch {
  epoch: number;
  publicKey: string;
  verifyKey: string;
  sealedPrivate: string;
  roomEpoch: number;
  groupEpoch: number;
  groupTag: string;
  signature?: string;
  makerSignature: string;
}

// The next team key, by one of the organizers holding the room key epoch it is sealed under, signed by its
// maker, which the server checks. A renewal also carries the previous key's signature, which members' apps
// check, and uses the newest live room key, unless no organizer who can sign in can open the newest.
export async function makeTeamEpoch(pool: Pool, initiativeId: string, participantId: string, next: NewTeamEpoch): Promise<TeamEpochOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: me } = await client.query<{ lead: boolean; sign_public_key: string | null }>(
      `select ${LEAD} as lead, p.sign_public_key from participants p where p.id = $1 and p.initiative_id = $2 for share`,
      [participantId, initiativeId],
    );
    await client.query('select 1 from team_key_epochs where initiative_id = $1 for update', [initiativeId]);
    const all = await teamEpochs(client, initiativeId);
    const newest = all.at(-1);
    const live = await liveRoomEpochs(client, initiativeId);
    const due = teamKeyDue(newest, live);
    const vouched = Boolean(
      newest?.makerSignature &&
        (await teamSigners(client, initiativeId)).some((s) => makerSignatureChecks(s.signPublicKey, initiativeId, { ...newest, makerSignature: newest.makerSignature! })),
    );
    const { rows: group } = await client.query('select 1 from group_key_epochs where initiative_id = $1 and epoch = $2', [initiativeId, next.groupEpoch]);
    const outcome: TeamEpochOutcome = !me[0]?.lead
      ? 'not_a_lead'
      : !(await ownRoomEpochs(client, initiativeId, participantId)).includes(next.roomEpoch)
        ? 'room_key_not_held'
        : next.epoch !== (newest?.epoch ?? 0) + 1
          ? 'not_next'
          : group.length === 0
            ? 'no_group_epoch'
            : !me[0]?.sign_public_key
              ? 'signing_key_required'
              : !makerSignatureChecks(me[0].sign_public_key, initiativeId, next)
                ? 'bad_maker_signature'
                : !newest || teamKeyUnopenable(newest, live)
                  ? 'made'
                  : !due && vouched
                    ? 'not_due'
                    : !next.signature
                      ? 'signature_required'
                      : next.roomEpoch !== Math.max(...live) || (due && next.roomEpoch <= newest.roomEpoch)
                        ? 'room_not_renewed'
                        : 'made';
    if (outcome !== 'made') {
      await client.query('rollback');
      return outcome;
    }
    const { rowCount } = await client.query(
      `insert into team_key_epochs (initiative_id, epoch, public_key, verify_key, sealed_private, room_epoch, group_epoch, group_tag, signature, maker_signature)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       on conflict do nothing`,
      [initiativeId, next.epoch, next.publicKey, next.verifyKey, next.sealedPrivate, next.roomEpoch, next.groupEpoch, next.groupTag, next.signature ?? null, next.makerSignature],
    );
    if (!rowCount) {
      await client.query('rollback');
      return 'not_next';
    }
    if (newest) await client.query('update team_key_epochs set renew_due_at = null where initiative_id = $1 and epoch = $2', [initiativeId, newest.epoch]);
    await client.query('commit');
    return 'made';
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// A member's new key, confirmed for the group: after someone on the team compares words with the member,
// their app signs the member's handle and key fingerprint with a team key epoch's signing half.
export function keyConfirmedText(initiativeId: string, handle: string, fingerprint: string): string {
  return `cva key confirmed v1|${initiativeId}|${handle}|${fingerprint}`;
}

export function keyConfirmationChecks(verifyKey: string, initiativeId: string, handle: string, fingerprint: string, signature: string): boolean {
  try {
    const key = createPublicKey({ key: Buffer.from(verifyKey, 'base64url'), format: 'der', type: 'spki' });
    return verify('sha256', Buffer.from(keyConfirmedText(initiativeId, handle, fingerprint)), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'));
  } catch {
    return false;
  }
}

export interface KeyConfirmation {
  handle: string;
  fingerprint: string;
  epoch: number;
  signature: string;
}

export type KeyConfirmationOutcome = 'confirmed' | 'not_a_lead' | 'no_member' | 'not_their_key' | 'no_epoch' | 'bad_signature';

// Keeps the newest confirmation, from someone on the team, for the member's current key, once the
// signature checks against that team key epoch. Encrypted under the content key, with no confirmer and no
// time.
export async function confirmMemberKey(
  pool: Pool,
  initiativeId: string,
  participantId: string,
  body: KeyConfirmation,
  km: { wrapDek: (dekRef: string, plaintext: string) => Promise<Buffer> },
  fingerprintOf: (publicKey: string) => string,
): Promise<KeyConfirmationOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: me } = await client.query<{ lead: boolean }>(
      `select ${LEAD} as lead from participants p where p.id = $1 and p.initiative_id = $2`,
      [participantId, initiativeId],
    );
    if (!me[0]?.lead) {
      await client.query('rollback');
      return 'not_a_lead';
    }
    const { rows: them } = await client.query<{ id: string; public_key: string | null; content_dek_ref: string }>(
      `select p.id, p.public_key, i.content_dek_ref from participants p join initiatives i on i.id = p.initiative_id
        where p.initiative_id = $1 and p.handle = $2 for update of p`,
      [initiativeId, body.handle],
    );
    const member = them[0];
    if (!member) {
      await client.query('rollback');
      return 'no_member';
    }
    if (!member.public_key || fingerprintOf(member.public_key) !== body.fingerprint) {
      await client.query('rollback');
      return 'not_their_key';
    }
    const { rows: epochs } = await client.query<{ verify_key: string }>(
      'select verify_key from team_key_epochs where initiative_id = $1 and epoch = $2',
      [initiativeId, body.epoch],
    );
    if (!epochs[0]) {
      await client.query('rollback');
      return 'no_epoch';
    }
    if (!keyConfirmationChecks(epochs[0].verify_key, initiativeId, body.handle, body.fingerprint, body.signature)) {
      await client.query('rollback');
      return 'bad_signature';
    }
    const sealed = await km.wrapDek(member.content_dek_ref, JSON.stringify({ fingerprint: body.fingerprint, epoch: body.epoch, signature: body.signature }));
    await client.query('update participants set key_confirmed_enc = $2 where id = $1', [member.id, sealed]);
    await client.query('commit');
    return 'confirmed';
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// Every member's confirmation, decrypted for members' apps. One that does not open is left out.
export async function keyConfirmations(
  db: Queryable,
  initiativeId: string,
  km: { unwrapDek: (dekRef: string, ciphertext: Buffer) => Promise<string> },
): Promise<KeyConfirmation[]> {
  const { rows } = await db.query<{ handle: string; key_confirmed_enc: Buffer; content_dek_ref: string }>(
    `select p.handle, p.key_confirmed_enc, i.content_dek_ref from participants p join initiatives i on i.id = p.initiative_id
      where p.initiative_id = $1 and p.key_confirmed_enc is not null order by p.handle`,
    [initiativeId],
  );
  const out: KeyConfirmation[] = [];
  for (const r of rows) {
    try {
      const kept = JSON.parse(await km.unwrapDek(r.content_dek_ref, r.key_confirmed_enc)) as Partial<KeyConfirmation>;
      if (typeof kept.fingerprint === 'string' && typeof kept.signature === 'string' && Number.isInteger(kept.epoch)) {
        out.push({ handle: r.handle, fingerprint: kept.fingerprint, epoch: kept.epoch as number, signature: kept.signature });
      }
    } catch {
    }
  }
  return out;
}
