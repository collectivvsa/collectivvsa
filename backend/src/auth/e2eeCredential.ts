// The credentials a browser sends under end-to-end encryption. The server never receives the password: it
// gets a value derived from it and stores an argon2id hash of that, with the member's public key and their
// private key locked by the password and, separately, by a recovery code.
import { createHmac } from 'node:crypto';
import argon2 from 'argon2';
import type { Config } from '../config.js';
import { RECOVERY_ALPHABET } from './recoveryCode.js';
import { usernameHashOf } from '../participants/username.js';
import { sealedSecondSchema, secondHalfSchema, type SecondHalfGiven } from '../secondKeys/repository.js';

const B64URL = '[A-Za-z0-9_-]';

export const SIGN_IN_PATTERN = `^${B64URL}{43}$`;
export const SALT_PATTERN = `^${B64URL}{22}$`;
export const PUBLIC_KEY_PATTERN = `^${B64URL}{100,160}$`;
export const LOCKED_KEY_PATTERN = `^v1\\.${B64URL}{16}\\.${B64URL}{100,400}$`;
export const RECOVERY_SELECTOR_PATTERN = `^[${RECOVERY_ALPHABET}]{6}$`;

export interface MemberKeys {
  signIn: string;
  salt: string;
  publicKey: string;
  privateKeyByPassword: string;
  recovery: RecoveryKeys;
  second?: SecondHalfGiven;
  secondByPassword?: string;
}
export interface RecoveryKeys {
  selector: string;
  signIn: string;
  privateKeyByRecovery: string;
  secondByRecovery?: string;
}

export const memberKeysSchema = {
  type: 'object',
  required: ['signIn', 'salt', 'publicKey', 'privateKeyByPassword', 'recovery'],
  additionalProperties: false,
  properties: {
    signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
    salt: { type: 'string', pattern: SALT_PATTERN },
    publicKey: { type: 'string', pattern: PUBLIC_KEY_PATTERN },
    privateKeyByPassword: { type: 'string', pattern: LOCKED_KEY_PATTERN },
    recovery: {
      type: 'object',
      required: ['selector', 'signIn', 'privateKeyByRecovery'],
      additionalProperties: false,
      properties: {
        selector: { type: 'string', pattern: RECOVERY_SELECTOR_PATTERN },
        signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
        privateKeyByRecovery: { type: 'string', pattern: LOCKED_KEY_PATTERN },
        secondByRecovery: sealedSecondSchema,
      },
    },
    second: secondHalfSchema,
    secondByPassword: sealedSecondSchema,
  },
} as const;

// An organizer credential: a value derived from the organizer key the browser made, the public key, and
// the private key locked by that key and by a recovery code.
export interface OrganizerKeys {
  signIn: string;
  publicKey: string;
  privateKeyByKey: string;
  recovery: RecoveryKeys;
  second?: SecondHalfGiven;
  secondByKey?: string;
}

export const organizerKeysSchema = {
  type: 'object',
  required: ['signIn', 'publicKey', 'privateKeyByKey', 'recovery'],
  additionalProperties: false,
  properties: {
    signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
    publicKey: { type: 'string', pattern: PUBLIC_KEY_PATTERN },
    privateKeyByKey: { type: 'string', pattern: LOCKED_KEY_PATTERN },
    recovery: memberKeysSchema.properties.recovery,
    second: secondHalfSchema,
    secondByKey: sealedSecondSchema,
  },
} as const;

// The password salt is a keyed hash (HMAC-SHA-256) of the group and the username, so it is the same before
// and after an account exists.
export function passwordSaltFor(config: Config, initiativeId: string, username: string): string {
  const key = createHmac('sha256', config.jwtSigningSecret!).update('cva password salt v1').digest();
  return createHmac('sha256', key).update(`${initiativeId}\u0000${username.toLowerCase()}`).digest().subarray(0, 16).toString('base64url');
}

export async function saltForName(config: Config, initiativeId: string, username: string): Promise<string> {
  return passwordSaltFor(config, initiativeId, await usernameHashOf(initiativeId, username));
}

export function hashSignIn(signIn: string): Promise<string> {
  return argon2.hash(signIn, { type: argon2.argon2id });
}
