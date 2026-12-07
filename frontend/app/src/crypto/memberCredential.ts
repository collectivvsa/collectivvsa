import { participantPrelogin } from '../api/auth';
import type { MemberKeysBody } from '../api/types';
import { deriveFromPassword, deriveFromSecret, exportPublicKey, generateMemberKeyPair, lockPrivateKey } from './e2ee';
import { newRecoveryCode } from './recoveryCode';

export interface ForSignIn {
  salt: string;
  signIn: string;
  lockKey: CryptoKey;
  convert: boolean;
}

export async function forSignIn(initiativeId: string, username: string, password: string, iterations?: number): Promise<ForSignIn> {
  const { salt, convert } = await participantPrelogin({ initiativeId, username });
  const { signIn, lockKey } = await deriveFromPassword(password, salt, iterations);
  return { salt, signIn, lockKey, convert };
}

export interface NewKeys {
  body: MemberKeysBody;
  recoveryCode: string;
  privateKey: CryptoKey;
}

export async function newKeys(derived: Pick<ForSignIn, 'salt' | 'signIn' | 'lockKey'>): Promise<NewKeys> {
  const pair = await generateMemberKeyPair();
  const code = newRecoveryCode();
  const fromCode = await deriveFromSecret(code.secret, 'recovery-code');
  return {
    body: {
      signIn: derived.signIn,
      salt: derived.salt,
      publicKey: await exportPublicKey(pair.publicKey),
      privateKeyByPassword: await lockPrivateKey(pair.privateKey, derived.lockKey, 'password'),
      recovery: {
        selector: code.selector,
        signIn: fromCode.signIn,
        privateKeyByRecovery: await lockPrivateKey(pair.privateKey, fromCode.lockKey, 'recovery-code'),
      },
    },
    recoveryCode: code.code,
    privateKey: pair.privateKey,
  };
}
