// Tells the server, as one yes or no, whether this member's app holds a team key it can seal to, so the
// organizers can see who can write to them. Sent by members' apps only, and only when the answer changes.
import { boundToSession, onSessionEnd } from './sessionEnd';
import { ApiError, type Fetcher } from '../api/client';
import { putTeamWriteState } from '../api/teamKeys';
import { knownKeysMark } from './knownKeys';
import { heldTeamKeys, sealingEpoch } from './teamKeyStore';

const reported = new Map<string, boolean>();
onSessionEnd(() => reported.clear());

export async function reportTeamCanWrite(fetcher: Fetcher, params: { initiativeId: string; subjectId: string }): Promise<void> {
  fetcher = boundToSession(fetcher);
  const { initiativeId, subjectId } = params;
  if (knownKeysMark(initiativeId, subjectId) === null) return;
  const held = heldTeamKeys(initiativeId, subjectId);
  if (!held || held.state.lead) return;
  const canWrite = sealingEpoch(initiativeId, subjectId) !== null;
  const key = `${initiativeId}|${subjectId}`;
  if (reported.get(key) === canWrite) return;
  reported.set(key, canWrite);
  try {
    await putTeamWriteState(fetcher, initiativeId, canWrite);
  } catch (err) {
    const refused = err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 429;
    if (!refused && reported.get(key) === canWrite) reported.delete(key);
  }
}
