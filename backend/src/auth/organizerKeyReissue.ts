// Path C: one accepted co-organizer asks and a different one approves, and after a 7-day wait the one who
// asked may take the organizer seat. The organizer or any co-organizer can stop it. The wait starts at the
// second approval and is paused while the group is frozen or under a legal hold.
import type { Pool, PoolClient } from 'pg';
import { decryptUsername, sealedNameOf, type SealedName, type UsernameDecryptor } from '../participants/username.js';

export const REISSUE_WINDOW_DAYS = 7;

// For 30 minutes after a seat moves, the new organizer may install a fresh credential, in case the reply
// was lost.
export const RECLAIM_WINDOW_MS = 30 * 60 * 1000;

export async function reclaimableByParticipant(
  db: Pool | PoolClient,
  initiativeId: string,
  participantId: string,
): Promise<boolean> {
  const { rows } = await db.query(
    `select 1 from organizer_key_reissues
      where initiative_id = $1
        and requested_by_participant_id = $2
        and status = 'claimed'
        and decided_at is not null
        and decided_at > now() - ($3 || ' milliseconds')::interval
     union all
     select 1 from organizer_handover_offers
      where initiative_id = $1
        and to_participant_id = $2
        and status = 'accepted'
        and decided_at is not null
        and decided_at > now() - ($3 || ' milliseconds')::interval
      limit 1`,
    [initiativeId, participantId, String(RECLAIM_WINDOW_MS)],
  );
  return rows.length > 0;
}

export type ReissueStatus = 'requested' | 'approved' | 'cancelled' | 'claimed';

export interface LiveReissue {
  id: string;
  initiativeId: string;
  requestedByParticipantId: string;
  approvedByParticipantId: string | null;
  status: ReissueStatus;
  eligibleAt: Date | null;
  frozenAt: Date | null;
  createdAt: Date;
}

const SELECT = `select id, initiative_id, requested_by_participant_id, approved_by_participant_id,
                       status, eligible_at, frozen_at, created_at
                  from organizer_key_reissues`;

function toReissue(row: {
  id: string;
  initiative_id: string;
  requested_by_participant_id: string;
  approved_by_participant_id: string | null;
  status: ReissueStatus;
  eligible_at: Date | null;
  frozen_at: Date | null;
  created_at: Date;
}): LiveReissue {
  return {
    id: row.id,
    initiativeId: row.initiative_id,
    requestedByParticipantId: row.requested_by_participant_id,
    approvedByParticipantId: row.approved_by_participant_id,
    status: row.status,
    eligibleAt: row.eligible_at,
    frozenAt: row.frozen_at,
    createdAt: row.created_at,
  };
}

export async function findLiveReissue(
  client: Pool | PoolClient,
  initiativeId: string,
): Promise<LiveReissue | null> {
  const { rows } = await client.query(
    `${SELECT} where initiative_id = $1 and status in ('requested', 'approved')`,
    [initiativeId],
  );
  return rows[0] ? toReissue(rows[0]) : null;
}

export async function countAcceptedCoOrganizers(
  client: Pool | PoolClient,
  initiativeId: string,
): Promise<number> {
  const { rows } = await client.query<{ n: string }>(
    `select count(*)::text as n from participants
      where initiative_id = $1 and co_organizer_state = 'accepted' and not is_organizer`,
    [initiativeId],
  );
  return Number(rows[0]?.n ?? '0');
}

export type RequestOutcome =
  | { ok: true; reissue: LiveReissue }
  | { ok: false; reason: 'already_pending' | 'not_enough_co_organizers' | 'not_a_co_organizer' };

function stillAcceptedCoOrganizerSql(participantId: string, initiativeId: string, generation: string): string {
  return `exists (
      select 1 from participants p
       where p.id = ${participantId}
         and p.initiative_id = ${initiativeId}
         and p.co_organizer_state = 'accepted'
         and p.auth_generation = ${generation}
    )`;
}

// A request needs at least two accepted co-organizers and is refused if the requester's standing or
// session changed. One made under a hold starts paused. One live request per group.
export async function requestReissue(
  pool: Pool,
  initiativeId: string,
  requesterParticipantId: string,
  requesterAuthGeneration: number,
): Promise<RequestOutcome> {
  if ((await countAcceptedCoOrganizers(pool, initiativeId)) < 2) {
    return { ok: false, reason: 'not_enough_co_organizers' };
  }
  try {
    const { rows } = await pool.query(
      `insert into organizer_key_reissues (initiative_id, requested_by_participant_id, frozen_at)
       select $1, $2, case when (i.frozen or i.legal_hold) then now() else null end
         from initiatives i
        where i.id = $1
          and ${stillAcceptedCoOrganizerSql('$2', '$1', '$3')}
       returning id, initiative_id, requested_by_participant_id, approved_by_participant_id,
                 status, eligible_at, frozen_at, created_at`,
      [initiativeId, requesterParticipantId, requesterAuthGeneration],
    );
    if (!rows[0]) return { ok: false, reason: 'not_a_co_organizer' };
    return { ok: true, reissue: toReissue(rows[0]) };
  } catch (err) {
    if ((err as { code?: string }).code === '23505') return { ok: false, reason: 'already_pending' };
    throw err;
  }
}

export type ApproveOutcome =
  | { ok: true; reissue: LiveReissue }
  | { ok: false; reason: 'nothing_pending' | 'already_approved' | 'same_person' | 'not_a_co_organizer' };

// Approval must come from a co-organizer other than the requester, checked in the statement that records
// it.
export async function approveReissue(
  pool: Pool,
  initiativeId: string,
  approverParticipantId: string,
  approverAuthGeneration: number,
): Promise<ApproveOutcome> {
  const { rows } = await pool.query(
    `update organizer_key_reissues
        set status = 'approved',
            approved_by_participant_id = $2,
            eligible_at = case when frozen_at is null then now() + ($3 || ' days')::interval else null end
      where initiative_id = $1
        and status = 'requested'
        and requested_by_participant_id <> $2
        and ${stillAcceptedCoOrganizerSql('$2', '$1', '$4')}
      returning id, initiative_id, requested_by_participant_id, approved_by_participant_id,
                status, eligible_at, frozen_at, created_at`,
    [initiativeId, approverParticipantId, String(REISSUE_WINDOW_DAYS), approverAuthGeneration],
  );
  if (rows[0]) return { ok: true, reissue: toReissue(rows[0]) };

  const live = await findLiveReissue(pool, initiativeId);
  if (!live) return { ok: false, reason: 'nothing_pending' };
  if (live.status === 'approved') return { ok: false, reason: 'already_approved' };
  if (live.requestedByParticipantId === approverParticipantId) return { ok: false, reason: 'same_person' };
  return { ok: false, reason: 'not_a_co_organizer' };
}

// Stops a pending request before it is claimed, recording who stopped it.
export async function cancelReissue(
  pool: Pool,
  initiativeId: string,
  cancellerParticipantId: string | null,
): Promise<boolean> {
  const { rowCount } = await pool.query(
    `update organizer_key_reissues
        set status = 'cancelled', cancelled_by_participant_id = $2, decided_at = now()
      where initiative_id = $1 and status in ('requested', 'approved')`,
    [initiativeId, cancellerParticipantId],
  );
  return (rowCount ?? 0) > 0;
}

export type ClaimOutcome =
  | { ok: true; reissue: LiveReissue }
  | { ok: false; reason: 'nothing_pending' | 'not_yet' | 'not_the_requester' | 'frozen' };

// The claim: only the requester, only once the wait has run out by the database clock, and never while the
// group is frozen or under a legal hold.
export async function claimReissue(
  pool: Pool | PoolClient,
  initiativeId: string,
  requesterParticipantId: string,
): Promise<ClaimOutcome> {
  const { rows } = await pool.query(
    `update organizer_key_reissues
        set status = 'claimed', decided_at = now()
      where initiative_id = $1
        and status = 'approved'
        and requested_by_participant_id = $2
        and frozen_at is null
        and eligible_at is not null
        and eligible_at <= now()
        and not exists (
          select 1 from initiatives i where i.id = $1 and (i.frozen or i.legal_hold)
        )
      returning id, initiative_id, requested_by_participant_id, approved_by_participant_id,
                status, eligible_at, frozen_at, created_at`,
    [initiativeId, requesterParticipantId],
  );
  if (rows[0]) return { ok: true, reissue: toReissue(rows[0]) };

  const live = await findLiveReissue(pool, initiativeId);
  if (!live || live.status !== 'approved') return { ok: false, reason: 'nothing_pending' };
  if (live.requestedByParticipantId !== requesterParticipantId) return { ok: false, reason: 'not_the_requester' };
  if (live.frozenAt) return { ok: false, reason: 'frozen' };
  const { rows: held } = await pool.query(
    'select 1 from initiatives where id = $1 and (frozen or legal_hold)',
    [initiativeId],
  );
  if (held.length > 0) return { ok: false, reason: 'frozen' };
  return { ok: false, reason: 'not_yet' };
}

// A legal hold pauses the wait, and lifting it resumes the wait with the time that was left.
export async function freezeReissueClock(client: Pool | PoolClient, initiativeId: string): Promise<void> {
  await client.query(
    `update organizer_key_reissues set frozen_at = now()
      where initiative_id = $1 and status in ('requested', 'approved') and frozen_at is null`,
    [initiativeId],
  );
}

export async function thawReissueClock(client: Pool | PoolClient, initiativeId: string): Promise<void> {
  await client.query(
    `update organizer_key_reissues
        set eligible_at = case
              when eligible_at is null and status = 'approved' then now() + ($2 || ' days')::interval
              when eligible_at is null then null
              else eligible_at + (now() - frozen_at)
            end,
            frozen_at = null
      where initiative_id = $1 and status in ('requested', 'approved') and frozen_at is not null`,
    [initiativeId, String(REISSUE_WINDOW_DAYS)],
  );
}

// Path C is for accepted co-organizers only, read again on each request. The organizer cannot use it.
export async function acceptedCoOrganizerId(
  client: Pool | PoolClient,
  auth: { role?: string; subjectId?: string; initiativeId?: string } | undefined,
  initiativeId: string,
): Promise<string | null> {
  if (auth?.role !== 'participant' || !auth.subjectId || auth.initiativeId !== initiativeId) return null;
  const { rows } = await client.query<{ id: string }>(
    `select id from participants
      where id = $1 and initiative_id = $2 and co_organizer_state = 'accepted' and not is_organizer`,
    [auth.subjectId, initiativeId],
  );
  return rows[0]?.id ?? null;
}

// Names a member by display name, or by handle when there is none, for the organizers deciding about a
// transfer or a return.
export async function displayNameForParticipant(
  client: Pool | PoolClient,
  participantId: string,
  km: UsernameDecryptor,
): Promise<string | null> {
  const { rows } = await client.query<{ handle: string; username_enc: Buffer | null; content_dek_ref: string }>(
    `select p.handle, p.username_enc, ini.content_dek_ref
       from participants p join initiatives ini on ini.id = p.initiative_id
      where p.id = $1`,
    [participantId],
  );
  const row = rows[0];
  if (!row) return null;
  const username = await decryptUsername(km, row.content_dek_ref, row.username_enc);
  return username ?? row.handle;
}

export async function sealedNameForParticipant(
  client: Pool | PoolClient,
  participantId: string,
  km: UsernameDecryptor,
): Promise<SealedName | null> {
  const { rows } = await client.query<{ handle: string; username_sealed: Buffer | null; username_hash_enc: Buffer | null; content_dek_ref: string }>(
    `select p.handle, p.username_sealed, p.username_hash_enc, ini.content_dek_ref
       from participants p join initiatives ini on ini.id = p.initiative_id
      where p.id = $1`,
    [participantId],
  );
  const row = rows[0];
  return row ? sealedNameOf(km, row.content_dek_ref, row.handle, row.username_sealed, row.username_hash_enc) : null;
}

export async function activeOrganizerCredentialId(
  client: Pool | PoolClient,
  initiativeId: string,
): Promise<string | null> {
  const { rows } = await client.query<{ id: string }>(
    'select id from organizer_credentials where initiative_id = $1 and revoked_at is null',
    [initiativeId],
  );
  return rows[0]?.id ?? null;
}
