// Prepares a member's credential in the browser. The password and the recovery code's secret leave this
// module only as values derived from them: a sign-in value to send, and lock keys that stay on the device.
import { participantPrelogin } from '../api/auth';
import type { MemberKeysBody } from '../api/types';
import { deriveFromPassword, deriveFromSecret, exportPublicKey, generateMemberKeyPair, lockPrivateKey } from './e2ee';
import { newRecoveryCode } from './recoveryCode';

export interface ForSignIn {
  salt: string;
  signIn: string;
  lockKey: CryptoKey;
}

// Sign-in: asks the server for the account's salt, sending the username's hash, then derives the sign-in
// value and the lock key from the password.
export async function forSignIn(initiativeId: string, username: string, password: string, iterations?: number): Promise<ForSignIn> {
  const { salt } = await participantPrelogin({ initiativeId, username });
  const { signIn, lockKey } = await deriveFromPassword(password, salt, iterations);
  return { salt, signIn, lockKey };
}

export interface NewKeys {
  body: MemberKeysBody;
  recoveryCode: string;
  privateKey: CryptoKey;
}

// A new account, or one reset by email: a new P-256 key pair, its private key locked under the password
// and under a new recovery code, and the code to show the member once.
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
