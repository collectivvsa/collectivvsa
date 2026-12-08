// Finds the member row behind a session, since an organizer signs in with a separate credential linked to
// their member row, and says whether that member is muted.
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

export interface MemberAuth {
  role?: string;
  initiativeId?: string;
  subjectId?: string;
  gen?: number;
}

export async function memberParticipantId(
  db: Queryable,
  auth: MemberAuth | undefined,
  initiativeId: string,
): Promise<string | null> {
  if (!auth?.subjectId || auth.initiativeId !== initiativeId) return null;

  if (auth.role === 'participant') {
    const { rows } = await db.query<{ id: string }>(
      'select id from participants where id = $1 and initiative_id = $2',
      [auth.subjectId, initiativeId],
    );
    return rows[0]?.id ?? null;
  }

  if (auth.role === 'organizer') {
    const { rows } = await db.query<{ participant_id: string }>(
      `select c.participant_id from organizer_credentials c
        where c.id = $1 and c.initiative_id = $2 and c.revoked_at is null`,
      [auth.subjectId, initiativeId],
    );
    return rows[0]?.participant_id ?? null;
  }

  return null;
}

// A member is muted by the operators, or by the organizer turning off their posting. The organizer's own
// posting switch never mutes them.
export async function isPublishingBlocked(
  db: Queryable,
  auth: MemberAuth | undefined,
  initiativeId: string,
): Promise<boolean> {
  const participantId = await memberParticipantId(db, auth, initiativeId);
  if (!participantId) return false;
  const { rows } = await db.query<{ blocked: boolean }>(
    'select (operator_muted or (not can_post and not is_organizer)) as blocked from participants where id = $1',
    [participantId],
  );
  return rows[0]?.blocked ?? false;
}
