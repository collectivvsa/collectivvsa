// Reset links sent to a member's or organizer's own notification email. The web server writes the request,
// and the notification sender, which can read the address, sends the link. The token is kept in plain text
// for its hour so it can be sent, beside an argon2id hash of its secret half.
import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { hashRecoveryVerifier, verifyRecoveryVerifier } from './recoveryCode.js';

const SELECTOR_BYTES = 8;
const VERIFIER_BYTES = 24;

export const RECOVERY_REQUEST_TTL_MS = 60 * 60 * 1000;

export interface GeneratedRecoveryRequest {
  token: string;
  selector: string;
  verifier: string;
}

export function generateRecoveryRequestToken(): GeneratedRecoveryRequest {
  const selector = randomBytes(SELECTOR_BYTES).toString('base64url');
  const verifier = randomBytes(VERIFIER_BYTES).toString('base64url');
  return { token: `${selector}.${verifier}`, selector, verifier };
}

export function parseRecoveryRequestToken(input: string): { selector: string; verifier: string } | null {
  const trimmed = input.trim();
  const dot = trimmed.indexOf('.');
  if (dot <= 0 || dot === trimmed.length - 1) return null;
  const selector = trimmed.slice(0, dot);
  const verifier = trimmed.slice(dot + 1);
  if (verifier.includes('.')) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(selector) || !/^[A-Za-z0-9_-]+$/.test(verifier)) return null;
  return { selector, verifier };
}

export type RecoveryRequestSubject =
  | { participantId: string; organizerCredentialId?: undefined }
  | { organizerCredentialId: string; participantId?: undefined };

// Finds the live link for a repeat ask, so the same link is sent again instead of being replaced.
export async function findLiveRecoveryRequest(
  client: Pool | PoolClient,
  subject: RecoveryRequestSubject,
): Promise<{ selector: string } | null> {
  const { participantId = null, organizerCredentialId = null } = subject;
  const { rows } = await client.query<{ selector: string }>(
    `select selector
       from recovery_requests
      where expires_at > now()
        and (
          (participant_id is not null and participant_id = $1)
          or (organizer_credential_id is not null and organizer_credential_id = $2)
        )
      limit 1`,
    [participantId, organizerCredentialId],
  );
  return rows[0] ?? null;
}

// One live link per account: a new one replaces the old, and expired requests are deleted. Each request
// records the credential generation it was issued against.
export async function createRecoveryRequest(
  client: Pool | PoolClient,
  params: {
    initiativeId: string;
    subject: RecoveryRequestSubject;
    token: GeneratedRecoveryRequest;
  },
): Promise<void> {
  const { participantId = null, organizerCredentialId = null } = params.subject;
  await client.query(
    `delete from recovery_requests
      where (participant_id is not null and participant_id = $1)
         or (organizer_credential_id is not null and organizer_credential_id = $2)
         or expires_at < now()`,
    [participantId, organizerCredentialId],
  );
  await client.query(
    `insert into recovery_requests
       (selector, verifier_hash, token, participant_id, organizer_credential_id, initiative_id,
        expires_at, auth_generation)
     values ($1, $2, $3, $4, $5, $6, now() + ($7 || ' milliseconds')::interval,
       coalesce(
         (select auth_generation from participants where id = $4),
         (select auth_generation from organizer_credentials where id = $5),
         0))`,
    [
      params.token.selector,
      await hashRecoveryVerifier(params.token.verifier),
      params.token.token,
      participantId,
      organizerCredentialId,
      params.initiativeId,
      String(RECOVERY_REQUEST_TTL_MS),
    ],
  );
}

export interface FoundRecoveryRequest {
  selector: string;
  verifierHash: string;
  participantId: string | null;
  organizerCredentialId: string | null;
  initiativeId: string;
  authGeneration: number;
}

// A link is honoured only within its hour and while its credential is unchanged. Any other link gets the
// same answer as an unknown one.
export async function findRecoveryRequest(
  client: Pool | PoolClient,
  selector: string,
): Promise<FoundRecoveryRequest | null> {
  const { rows } = await client.query<{
    selector: string;
    verifier_hash: string;
    participant_id: string | null;
    organizer_credential_id: string | null;
    initiative_id: string;
    auth_generation: number;
  }>(
    `select r.selector, r.verifier_hash, r.participant_id, r.organizer_credential_id, r.initiative_id,
            r.auth_generation
       from recovery_requests r
       left join participants p on p.id = r.participant_id
       left join organizer_credentials oc on oc.id = r.organizer_credential_id
      where r.selector = $1
        and r.expires_at > now()
        and coalesce(p.auth_generation, oc.auth_generation) = r.auth_generation
        and (oc.id is null or oc.revoked_at is null)`,
    [selector],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    selector: row.selector,
    verifierHash: row.verifier_hash,
    participantId: row.participant_id,
    organizerCredentialId: row.organizer_credential_id,
    initiativeId: row.initiative_id,
    authGeneration: row.auth_generation,
  };
}

// Deletes every pending link of an account, its plain-text token included, when the account's credential
// changes.
export async function forgetRecoveryRequestsForSubject(
  client: Pool | PoolClient,
  subject: RecoveryRequestSubject,
): Promise<void> {
  const { participantId = null, organizerCredentialId = null } = subject;
  await client.query(
    `delete from recovery_requests
      where (participant_id is not null and participant_id = $1)
         or (organizer_credential_id is not null and organizer_credential_id = $2)`,
    [participantId, organizerCredentialId],
  );
}

// Spends a link once, and only at the generation it was checked at.
export async function consumeRecoveryRequest(
  client: Pool | PoolClient,
  selector: string,
  expectedGeneration: number,
): Promise<boolean> {
  const { rowCount } = await client.query(
    'delete from recovery_requests where selector = $1 and auth_generation = $2',
    [selector, expectedGeneration],
  );
  return (rowCount ?? 0) > 0;
}

export async function verifyRecoveryRequest(
  found: FoundRecoveryRequest | null,
  verifier: string,
): Promise<boolean> {
  return verifyRecoveryVerifier(found?.verifierHash ?? null, verifier);
}

// For the Data tab: only whether a live link exists, never the token.
export async function hasLiveRecoveryRequest(
  client: Pool | PoolClient,
  subject: RecoveryRequestSubject,
): Promise<boolean> {
  const { participantId = null, organizerCredentialId = null } = subject;
  const { rows } = await client.query<{ live: boolean }>(
    `select exists(
       select 1 from recovery_requests
        where expires_at > now()
          and ((participant_id is not null and participant_id = $1)
            or (organizer_credential_id is not null and organizer_credential_id = $2))
     ) as live`,
    [participantId, organizerCredentialId],
  );
  return rows[0]?.live ?? false;
}
