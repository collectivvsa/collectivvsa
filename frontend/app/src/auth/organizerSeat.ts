import { ApiError, type Fetcher } from '../api/client';
import { requireNewPassword } from './passwordRule';
import { getMyKeys } from '../api/participants';
import { openOrganizerReturn, organizerReturnStatus, participantPrelogin, type RetiredKeyProof, type ReturnMethod } from '../api/auth';
import { getOrganizerKeys } from '../api/initiatives';
import type { OrganizerKeysBody } from '../api/types';
import { checkedPublicKey, deriveFromPassword, deriveFromSecret, lockPrivateKey, unlockPrivateKey } from '../crypto/e2ee';
import { newOrganizerKeys } from '../crypto/organizerCredential';
import { ServerMadeOrganizerSecretError } from './organizerCreate';
import { PASSWORD_INCORRECT, withFreshSelector } from './memberRecovery';
import { ORGANIZER_KEY_INCORRECT } from './organizerRecovery';
import { NAME_RULE, usernameHash } from '../crypto/usernameHash';
import { openNameForSelf, sealNameForSelf } from '../crypto/sealedUsername';

export async function outgoingMemberKey(
  fetcher: Fetcher,
  initiativeId: string,
  params: { organizerKey: string; password: string; salt: string },
): Promise<{ signIn: string; salt: string; privateKeyByPassword: string; keySignIn: string }> {
  const keys = await getOrganizerKeys(fetcher, initiativeId);
  const fromKey = await deriveFromSecret(params.organizerKey, 'organizer-key');
  let privateKey: CryptoKey;
  try {
    privateKey = await unlockPrivateKey(keys.privateKeyByKey, fromKey.lockKey, 'organizer-key', true);
  } catch {
    throw new ApiError(403, ORGANIZER_KEY_INCORRECT);
  }
  requireNewPassword(params.password);
  const password = await deriveFromPassword(params.password, params.salt);
  return {
    signIn: password.signIn,
    salt: params.salt,
    privateKeyByPassword: await lockPrivateKey(privateKey, password.lockKey, 'password'),
    keySignIn: fromKey.signIn,
  };
}

export async function seatNeedsPassword(fetcher: Fetcher, initiativeId: string): Promise<boolean> {
  try {
    await getMyKeys(fetcher, initiativeId);
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return false;
    throw err;
  }
}

export async function takeSeat(
  fetcher: Fetcher,
  initiativeId: string,
  password: string | undefined,
  send: (organizerCredential: OrganizerKeysBody) => Promise<{ organizerKey: string | null; recoveryCode: string | null }>,
): Promise<{ organizerKey: string; recoveryCode: string }> {
  const fill = (result: { organizerKey: string | null; recoveryCode: string | null }, fresh: { organizerKey: string; recoveryCode: string }) => {
    if (result.organizerKey !== null || result.recoveryCode !== null) throw new ServerMadeOrganizerSecretError();
    return { organizerKey: fresh.organizerKey, recoveryCode: fresh.recoveryCode };
  };

  let carry: { privateKey: CryptoKey; publicKey: string } | undefined;
  if (password !== undefined) {
    const keys = await getMyKeys(fetcher, initiativeId);
    const derived = await deriveFromPassword(password, keys.passwordSalt);
    try {
      carry = { privateKey: await unlockPrivateKey(keys.privateKeyByPassword, derived.lockKey, 'password', true), publicKey: keys.publicKey };
    } catch {
      throw new ApiError(403, PASSWORD_INCORRECT);
    }
  }
  return withFreshSelector(async () => {
    const fresh = await newOrganizerKeys(carry ? { carry } : {});
    return fill(await send(fresh.body), fresh);
  });
}

export async function returnStatus(initiativeId: string, organizerKey: string) {
  const derived = await deriveFromSecret(organizerKey, 'organizer-key');
  const signIn = derived.signIn;
  const status = await organizerReturnStatus({ initiativeId, signIn });
  if (status.username === null && status.nameSelf && status.keys && status.nameHash) {
    const key = await unlockPrivateKey(status.keys.privateKeyByKey, derived.lockKey, 'organizer-key', true).catch(() => null);
    const own = key ? await checkedPublicKey(key, status.keys.publicKey).catch(() => null) : null;
    const opened = key && own ? await openNameForSelf(status.nameSelf, key, own, initiativeId) : null;
    if (opened && NAME_RULE.test(opened) && (await usernameHash(initiativeId, opened)) === status.nameHash) status.username = opened;
  }
  return { status, proof: { signIn } satisfies RetiredKeyProof };
}

export async function openReturn(params: {
  initiativeId: string;
  organizerKey: string;
  proof: RetiredKeyProof;
  keys?: { publicKey: string; privateKeyByKey: string };
  method: ReturnMethod;
  password: string;
  username?: string;
  loginName: string | null;
}) {
  const { initiativeId, proof, method } = params;
  const ownKey = params.keys
    ? await unlockPrivateKey(params.keys.privateKeyByKey, (await deriveFromSecret(params.organizerKey, 'organizer-key')).lockKey, 'organizer-key', true)
    : null;
  const ownPublic = ownKey && params.keys ? await checkedPublicKey(ownKey, params.keys.publicKey) : null;
  const named = params.username === undefined
    ? {}
    : {
        usernameHash: await usernameHash(initiativeId, params.username),
        ...(ownKey && ownPublic ? { usernameSelf: await sealNameForSelf(params.username, ownKey, ownPublic, initiativeId) } : {}),
      };
  const name = params.username ?? params.loginName;
  if (!name) throw new ApiError(400, 'username_required');
  requireNewPassword(params.password);
  const { salt } = await participantPrelogin({ initiativeId, username: name });
  const password = await deriveFromPassword(params.password, salt);
  const privateKeyByPassword = ownKey ? await lockPrivateKey(ownKey, password.lockKey, 'password') : undefined;
  return openOrganizerReturn({
    initiativeId,
    ...proof,
    method,
    ...named,
    pending: { signIn: password.signIn, salt, ...(privateKeyByPassword ? { privateKeyByPassword } : {}) },
  });
}
