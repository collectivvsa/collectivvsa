// Opens the member's private key again when this device's copy is gone, with the password for a member or
// the organizer key for an organizer. The secret is used only in the browser, and the key is then held in
// memory only.
import { ApiError, type Fetcher } from '../api/client';
import { getMyKeys } from '../api/participants';
import { getOrganizerKeys } from '../api/initiatives';
import { deriveFromPassword, deriveFromSecret } from '../crypto/e2ee';
import { holdAfterSignIn, memberKeysEpoch } from '../crypto/memberKeys';
import { PASSWORD_INCORRECT } from './memberRecovery';

export function reopenSecretFrom(role: 'participant' | 'organizer', typed: string): string {
  return role === 'organizer' ? typed.trim() : typed;
}

export async function reopenMemberKey(
  fetcher: Fetcher,
  params: { initiativeId: string; subjectId: string; role: 'participant' | 'organizer'; secret: string },
): Promise<void> {
  const startedIn = memberKeysEpoch();
  if (params.role === 'organizer') {
    const keys = await getOrganizerKeys(fetcher, params.initiativeId);
    const { lockKey, secondLock } = await deriveFromSecret(params.secret, 'organizer-key');
    try {
      await holdAfterSignIn({
        initiativeId: params.initiativeId, subjectId: params.subjectId, lockKey, secondLock, purpose: 'organizer-key',
        keys: { publicKey: keys.publicKey, privateKey: keys.privateKeyByKey, second: keys.second }, startedIn,
      });
    } catch {
      throw new ApiError(403, 'organizer_key_incorrect');
    }
    return;
  }
  const keys = await getMyKeys(fetcher, params.initiativeId);
  const { lockKey, secondLock } = await deriveFromPassword(params.secret, keys.passwordSalt);
  try {
    await holdAfterSignIn({
      initiativeId: params.initiativeId, subjectId: params.subjectId, lockKey, secondLock, purpose: 'password',
      keys: { publicKey: keys.publicKey, privateKey: keys.privateKeyByPassword, second: keys.second }, startedIn,
    });
  } catch {
    throw new ApiError(403, PASSWORD_INCORRECT);
  }
}

export async function accountHasKey(fetcher: Fetcher, initiativeId: string, role: 'participant' | 'organizer'): Promise<boolean> {
  try {
    if (role === 'organizer') await getOrganizerKeys(fetcher, initiativeId);
    else await getMyKeys(fetcher, initiativeId);
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return false;
    throw err;
  }
}
