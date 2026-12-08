// The server half of blind RSA signatures (RFC 9474, RSABSSA-SHA384-PSS-Randomized). The server signs a
// blinded value and never sees the message until a token is attached, so a token cannot be linked to the
// request that produced it.
import {
  type KeyObject,
  constants,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPair,
  privateDecrypt,
  publicEncrypt,
  timingSafeEqual,
  verify,
} from 'node:crypto';
import { promisify } from 'node:util';

const generateRsaKeyPair = promisify(generateKeyPair);

// New signing keys are 3072-bit RSA. Each check takes the length of the key in hand, so an older 2048-bit
// key still works for its own week's tokens.
export const MODULUS_BITS = 3072;

export const ACCEPTED_MODULUS_BYTES: readonly number[] = [256, MODULUS_BITS / 8];

export function modulusBytesOf(key: KeyObject): number {
  const bits = key.asymmetricKeyDetails?.modulusLength;
  if (key.asymmetricKeyType !== 'rsa' || !bits) throw new BlindSignInputError('not an RSA key');
  return Math.ceil(bits / 8);
}

export const PREPARED_MESSAGE_BYTES = 64;

const PSS_SALT_BYTES = 48;

export class BlindSignInputError extends Error {
  constructor(reason: string) {
    super(`blind_sign_input: ${reason}`);
    this.name = 'BlindSignInputError';
  }
}

export interface BlindKeyPairDer {
  publicKeyDer: Buffer;
  privateKeyDer: Buffer;
}

export async function generateBlindKeyPair(): Promise<BlindKeyPairDer> {
  const { publicKey, privateKey } = await generateRsaKeyPair('rsa', { modulusLength: MODULUS_BITS, publicExponent: 65537 });
  return {
    publicKeyDer: publicKey.export({ type: 'spki', format: 'der' }),
    privateKeyDer: privateKey.export({ type: 'pkcs8', format: 'der' }),
  };
}

// Signs a blinded value exactly one modulus long, then checks the signature before returning it.
export function blindSign(privateKeyDer: Buffer, publicKeyDer: Buffer, blinded: Buffer): Buffer {
  const privateKey = createPrivateKey({ key: privateKeyDer, format: 'der', type: 'pkcs8' });
  const publicKey = createPublicKey({ key: publicKeyDer, format: 'der', type: 'spki' });
  if (blinded.length !== modulusBytesOf(publicKey)) throw new BlindSignInputError('wrong length');
  let signature: Buffer;
  try {
    signature = privateDecrypt({ key: privateKey, padding: constants.RSA_NO_PADDING }, blinded);
  } catch {
    throw new BlindSignInputError('out of range');
  }
  const check = publicEncrypt({ key: publicKey, padding: constants.RSA_NO_PADDING }, signature);
  if (check.length !== blinded.length || !timingSafeEqual(check, blinded)) {
    throw new Error('blind signature self-check failed');
  }
  return signature;
}

// A finished token is an RSASSA-PSS signature with SHA-384 over the prepared message.
export function verifyToken(publicKeyDer: Buffer, prepared: Buffer, signature: Buffer): boolean {
  if (prepared.length !== PREPARED_MESSAGE_BYTES) return false;
  try {
    const publicKey = createPublicKey({ key: publicKeyDer, format: 'der', type: 'spki' });
    if (signature.length !== modulusBytesOf(publicKey)) return false;
    return verify('sha384', prepared, { key: publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: PSS_SALT_BYTES }, signature);
  } catch {
    return false;
  }
}

// A spent token is recorded as a SHA-256 hash, never the message itself.
export function tokenHash(prepared: Buffer): string {
  return createHash('sha256').update(prepared).digest('hex');
}
