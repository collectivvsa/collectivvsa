// Who may act with organizing authority: the organizer and the accepted co-organizers, read from the
// database on each check, so a revocation or a recovery takes effect on the next request.
import type { Pool, PoolClient } from 'pg';
import { isPublishingBlocked, type MemberAuth } from './memberSeat.js';
import { organizerCredentialStillLive } from './organizerCredentials.js';

type Queryable = Pool | PoolClient;

// The organizer as the token says, without reading the database.
export function isMainOrganizer(auth: MemberAuth | undefined, initiativeId: string): boolean {
  return auth?.role === 'organizer' && auth.initiativeId === initiativeId;
}

// Organizing authority belongs to the organizer with a live credential at the token's generation, or to a
// member who accepted a co-organizer invitation, at the token's generation. A pending or declined
// invitation gives none.
export async function isLead(db: Queryable, auth: MemberAuth | undefined, initiativeId: string): Promise<boolean> {
  if (auth?.role === 'organizer') {
    if (auth.initiativeId !== initiativeId || !auth.subjectId || auth.gen === undefined) return false;
    return organizerCredentialStillLive(
      db,
      { subjectId: auth.subjectId, role: auth.role, initiativeId: auth.initiativeId, gen: auth.gen },
      initiativeId,
    );
  }
  if (auth?.role !== 'participant' || auth.initiativeId !== initiativeId || !auth.subjectId || auth.gen === undefined) return false;
  const { rows } = await db.query(
    `select 1 from participants
      where id = $1 and initiative_id = $2 and co_organizer_state = 'accepted' and auth_generation = $3 limit 1`,
    [auth.subjectId, initiativeId, auth.gen],
  );
  return rows.length > 0;
}

export async function refuseUnlessLead(
  db: Queryable,
  auth: MemberAuth | undefined,
  initiativeId: string,
  reply: { code(status: number): void },
): Promise<boolean> {
  if (await isLead(db, auth, initiativeId)) return false;
  reply.code(403);
  return true;
}

// Refuses a write reserved to the organizers when the caller has lost that standing or is muted.
export type LeadWriteRefusal = 'organizer_only' | 'chat_disabled' | null;

export async function leadWriteRefusal(
  db: Queryable,
  auth: MemberAuth | undefined,
  initiativeId: string,
): Promise<LeadWriteRefusal> {
  if (!(await isLead(db, auth, initiativeId))) return 'organizer_only';
  if (await isPublishingBlocked(db, auth, initiativeId)) return 'chat_disabled';
  return null;
}

// Refuses a member's write while that member is muted.
export async function memberWriteRefusal(
  db: Queryable,
  auth: MemberAuth | undefined,
  initiativeId: string,
): Promise<'chat_disabled' | null> {
  return (await isPublishingBlocked(db, auth, initiativeId)) ? 'chat_disabled' : null;
}
