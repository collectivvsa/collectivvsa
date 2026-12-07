import type { OrganizerKeysBody } from '../api/types';
import { b64urlEncode, randomBytes } from './bytes';
import { checkedPublicKey, deriveFromSecret, exportPublicKey, generateMemberKeyPair, lockPrivateKey } from './e2ee';
import { newRecoveryCode } from './recoveryCode';

export function newOrganizerKey(): string {
  return b64urlEncode(randomBytes(32));
}

export interface NewOrganizerKeys {
  body: OrganizerKeysBody;
  organizerKey: string;
  recoveryCode: string;
  lockKey: CryptoKey;
}

export async function newOrganizerKeys(opts: { carry?: { privateKey: CryptoKey; publicKey: string } } = {}): Promise<NewOrganizerKeys> {
  const { carry } = opts;
  const pair = carry ?? (await generateMemberKeyPair());
  const publicKey = carry ? await checkedPublicKey(carry.privateKey, carry.publicKey) : await exportPublicKey((pair as CryptoKeyPair).publicKey);
  const organizerKey = newOrganizerKey();
  const fromKey = await deriveFromSecret(organizerKey, 'organizer-key');
  const code = newRecoveryCode();
  const fromCode = await deriveFromSecret(code.secret, 'recovery-code');
  return {
    body: {
      signIn: fromKey.signIn,
      publicKey,
      privateKeyByKey: await lockPrivateKey(pair.privateKey, fromKey.lockKey, 'organizer-key'),
      recovery: {
        selector: code.selector,
        signIn: fromCode.signIn,
        privateKeyByRecovery: await lockPrivateKey(pair.privateKey, fromCode.lockKey, 'recovery-code'),
      },
    },
    organizerKey,
    recoveryCode: code.code,
    lockKey: fromKey.lockKey,
  };
}
