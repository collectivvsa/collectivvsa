// A member's sign-in. The password stays in the browser: only a sign-in value derived from it is sent.
// Once the session is in place, the member's private key is opened with it and held.
import { participantLogin } from '../api/auth';
import type { AccessTokenResult } from '../api/types';
import { decodeTokenClaims } from '../api/accessTokenClaims';
import { forSignIn } from '../crypto/memberCredential';
import { holdAfterSignIn } from '../crypto/memberKeys';
import { holdTypedName } from '../crypto/typedName';

export interface MemberSignIn {
  result: AccessTokenResult;
  holdKeys: () => Promise<void>;
}

export async function signInMember(params: { initiativeId: string; username: string; password: string }): Promise<MemberSignIn> {
  const { initiativeId, username, password } = params;
  const derived = await forSignIn(initiativeId, username, password);
  const result = await participantLogin({ initiativeId, username, signIn: derived.signIn });

  const keys = result.keys;
  const holdKeys = async () => {
    const subjectId = decodeTokenClaims(result.accessToken)?.sub;
    if (subjectId) holdTypedName(initiativeId, subjectId, username);
    if (!keys || !subjectId) return;
    await holdAfterSignIn({
      initiativeId,
      subjectId,
      lockKey: derived.lockKey,
      secondLock: derived.secondLock,
      purpose: 'password',
      keys: { publicKey: keys.publicKey, privateKey: keys.privateKeyByPassword, second: keys.second },
      unlockSecret: result.unlockSecret,
    });
  };
  return { result, holdKeys };
}
