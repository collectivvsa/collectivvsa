import { b64urlDecode, b64urlEncode, randomBytes, utf8 } from './bytes';
import { exportPublicKey } from './e2ee';
import { ownSealingKey } from './knownKeys';

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;

export interface SigningKey {
  publicKey: string;
  privateKey: CryptoKey;
}

export async function newSigningKey(): Promise<{ publicKey: string; pair: CryptoKeyPair }> {
  const pair = await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']);
  return { publicKey: await exportPublicKey(pair.publicKey), pair };
}

const lockLabel = (initiativeId: string, ownPublicKey: string, signPublicKey: string) =>
  utf8(`cva team signing key own v1|${initiativeId}|${ownPublicKey}|${signPublicKey}`);

export async function lockSigningKey(
  signPrivate: CryptoKey,
  signPublicKey: string,
  ownPrivateKey: CryptoKey,
  ownPublicKey: string,
  initiativeId: string,
): Promise<string> {
  const what = lockLabel(initiativeId, ownPublicKey, signPublicKey);
  const key = await ownSealingKey(ownPrivateKey, ownPublicKey, what);
  const raw = new Uint8Array(await crypto.subtle.exportKey('pkcs8', signPrivate));
  try {
    const iv = randomBytes(12);
    const locked = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: what }, key, raw));
    return `k1.${b64urlEncode(iv)}.${b64urlEncode(locked)}`;
  } finally {
    raw.fill(0);
  }
}

export async function unlockSigningKey(
  locked: string,
  signPublicKey: string,
  ownPrivateKey: CryptoKey,
  ownPublicKey: string,
  initiativeId: string,
): Promise<SigningKey> {
  const [version, iv, body, extra] = locked.split('.');
  if (version !== 'k1' || !iv || !body || extra !== undefined) throw new Error('not a signing key of your own');
  const what = lockLabel(initiativeId, ownPublicKey, signPublicKey);
  const key = await ownSealingKey(ownPrivateKey, ownPublicKey, what);
  const raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv), additionalData: what }, key, b64urlDecode(body)));
  try {
    return { publicKey: signPublicKey, privateKey: await crypto.subtle.importKey('pkcs8', raw, ECDSA, false, ['sign']) };
  } finally {
    raw.fill(0);
  }
}

export function makerSignedText(initiativeId: string, epoch: number, publicKey: string, verifyKey: string): string {
  return `cva team key maker v1|${initiativeId}|${epoch}|${publicKey}|${verifyKey}`;
}

export async function signAsMaker(signing: SigningKey, initiativeId: string, epoch: number, publicKey: string, verifyKey: string): Promise<string> {
  return b64urlEncode(new Uint8Array(await crypto.subtle.sign(SIGN, signing.privateKey, utf8(makerSignedText(initiativeId, epoch, publicKey, verifyKey)))));
}

const CHECKED_KEPT = 512;
const checked = new Map<string, boolean>();
function rememberCheck(key: string, ok: boolean): boolean {
  checked.delete(key);
  checked.set(key, ok);
  if (checked.size > CHECKED_KEPT) checked.delete(checked.keys().next().value!);
  return ok;
}

export async function checkMakerSignature(
  signPublicKey: string,
  initiativeId: string,
  epoch: number,
  publicKey: string,
  verifyKey: string,
  signature: string,
): Promise<boolean> {
  const memo = JSON.stringify([signPublicKey, initiativeId, epoch, publicKey, verifyKey, signature]);
  const known = checked.get(memo);
  if (known !== undefined) return rememberCheck(memo, known);
  try {
    const key = await crypto.subtle.importKey('spki', b64urlDecode(signPublicKey), ECDSA, false, ['verify']);
    return rememberCheck(memo, await crypto.subtle.verify(SIGN, key, b64urlDecode(signature), utf8(makerSignedText(initiativeId, epoch, publicKey, verifyKey))));
  } catch {
    return rememberCheck(memo, false);
  }
}
