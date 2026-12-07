import type { Pool, PoolClient } from 'pg';
import { isPublishingBlocked, type MemberAuth } from './memberSeat.js';
import { organizerCredentialStillLive } from './organizerCredentials.js';

type Queryable = Pool | PoolClient;

export function isMainOrganizer(auth: MemberAuth | undefined, initiativeId: string): boolean {
  return auth?.role === 'organizer' && auth.initiativeId === initiativeId;
}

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

export async function memberWriteRefusal(
  db: Queryable,
  auth: MemberAuth | undefined,
  initiativeId: string,
): Promise<'chat_disabled' | null> {
  return (await isPublishingBlocked(db, auth, initiativeId)) ? 'chat_disabled' : null;
}
