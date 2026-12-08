// Who may read the Verified chat: the organizers, and members the organizing team verified in person. The
// mark is kept inside the member's encrypted organizing record, and is read again on every check.
import type { Queryable } from '../noShortcuts/common.js';
import { contentDekRef, decodeOrganizingMeta, isVerifiedMeta } from '../noShortcuts/common.js';
import { isLead } from './lead.js';
import type { MemberAuth } from './memberSeat.js';

export interface VerifiedKeyManager {
  unwrapDek(dekRef: string, enc: Buffer): Promise<string>;
}

export async function isVerifiedMember(db: Queryable, km: VerifiedKeyManager, initiativeId: string, participantId: string): Promise<boolean> {
  const { rows } = await db.query<{ organizing_meta_enc: Buffer | null; lead: boolean }>(
    `select organizing_meta_enc, (is_organizer or co_organizer_state = 'accepted') as lead
       from participants where id = $1 and initiative_id = $2`,
    [participantId, initiativeId],
  );
  const row = rows[0];
  if (!row || row.lead || !row.organizing_meta_enc) return false;
  const dekRef = await contentDekRef(db, initiativeId);
  if (!dekRef) return false;
  return isVerifiedMeta(await decodeOrganizingMeta(km, dekRef, row.organizing_meta_enc));
}

export async function verifiedChatStanding(
  db: Queryable,
  km: VerifiedKeyManager,
  auth: MemberAuth | undefined,
  initiativeId: string,
): Promise<'reader' | 'outside'> {
  return (await canReadVerified(db, km, auth, initiativeId)) ? 'reader' : 'outside';
}

export async function canReadVerified(db: Queryable, km: VerifiedKeyManager, auth: MemberAuth | undefined, initiativeId: string): Promise<boolean> {
  if (!auth || auth.initiativeId !== initiativeId) return false;
  if (await isLead(db, auth, initiativeId)) return true;
  if (auth.role !== 'participant' || !auth.subjectId) return false;
  return isVerifiedMember(db, km, initiativeId, auth.subjectId);
}
