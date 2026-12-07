import { participantLogin } from '../api/auth';
import type { AccessTokenResult } from '../api/types';
import { decodeTokenClaims } from '../api/accessTokenClaims';
import { forSignIn } from '../crypto/memberCredential';
import { holdAfterSignIn } from '../crypto/memberKeys';
import { holdTypedName } from '../crypto/typedName';

export class ConversionClosedError extends Error {
  constructor() {
    super('This account has not moved to the new sign-in, and moving it over is closed');
    this.name = 'ConversionClosedError';
  }
}

export interface MemberSignIn {
  result: AccessTokenResult;
  holdKeys: () => Promise<void>;
}

export async function signInMember(params: { initiativeId: string; username: string; password: string }): Promise<MemberSignIn> {
  const { initiativeId, username, password } = params;
  const derived = await forSignIn(initiativeId, username, password);
  if (derived.convert) throw new ConversionClosedError();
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
      purpose: 'password',
      keys: { publicKey: keys.publicKey, privateKey: keys.privateKeyByPassword },
      unlockSecret: result.unlockSecret,
    });
  };
  return { result, holdKeys };
}
