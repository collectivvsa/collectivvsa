import { organizerLogin } from '../api/auth';
import type { AccessTokenResult } from '../api/types';
import { decodeTokenClaims } from '../api/accessTokenClaims';
import { deriveFromSecret } from '../crypto/e2ee';
import { holdAfterSignIn } from '../crypto/memberKeys';

export interface OrganizerSignIn {
  result: AccessTokenResult;
  holdKeys: () => Promise<void>;
}

export async function signInOrganizer(params: { initiativeId: string; organizerKey: string }): Promise<OrganizerSignIn> {
  const { initiativeId, organizerKey } = params;
  const fromKey = await deriveFromSecret(organizerKey, 'organizer-key');
  const result = await organizerLogin({ initiativeId, signIn: fromKey.signIn });
  const keys = result.organizerKeys;

  const holdKeys = async () => {
    const subjectId = decodeTokenClaims(result.accessToken)?.sub;
    if (!keys || !subjectId) return;
    await holdAfterSignIn({
      initiativeId,
      subjectId,
      lockKey: fromKey.lockKey,
      purpose: 'organizer-key',
      keys: { publicKey: keys.publicKey, privateKey: keys.privateKeyByKey },
      unlockSecret: result.unlockSecret,
    });
  };
  return { result, holdKeys };
}
