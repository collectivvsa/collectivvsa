// The direct handover: the organizer offers the seat to an accepted co-organizer, and it moves when they
// accept. The offer holds the outgoing organizer's new member password hash and salt and their locked
// private key, cleared when it ends: accepted, withdrawn, declined or lapsed after 7 days.
import type { Pool, PoolClient } from 'pg';
import type { OrganizerKeys } from './e2eeCredential.js';
import type { AnswerKeyManager } from '../participants/answerLink.js';
import {
  demoteSittingOrganizer,
  lockInitiativeForTransfer,
  lockSittingOrganizer,
  organizerSecretsFromBrowser,
  promoteAndReissueCredential,
} from './organizerTransfer.js';
import { keepPendingSecondHalf } from '../secondKeys/repository.js';

type Queryable = Pool | PoolClient;

export const HANDOVER_OFFER_DAYS = 7;

export interface LiveHandoverOffer {
  id: string;
  fromParticipantId: string;
  toParticipantId: string;
  stayCoOrganizer: boolean;
  createdAt: Date;
  expiresAt: Date;
  holdsOutgoingKey: boolean;
}

const MAKER_STILL_HOLDS_THE_KEY = `exists (
  select 1 from organizer_credentials oc
   where oc.id = o.from_credential_id
     and oc.revoked_at is null
     and oc.auth_generation = o.from_auth_generation
)`;

// Settles every offer that cannot be accepted any more, because it lapsed or its maker's credential was
// retired or recovered, and clears its password and key. Under a legal hold or freeze only those are
// cleared.
export async function settleDeadHandoverOffers(client: Queryable, initiativeId: string | null): Promise<number> {
  const { rows } = await client.query<{ settled: number }>(
    'select cva_settle_dead_handover_offers($1::text) as settled',
    [initiativeId],
  );
  return rows[0]?.settled ?? 0;
}

// The closing process runs this over every group on its regular sweep.
export async function sweepDeadHandoverOffers(db: Queryable): Promise<number> {
  return settleDeadHandoverOffers(db, null);
}

export async function findLiveHandoverOffer(client: Queryable, initiativeId: string): Promise<LiveHandoverOffer | null> {
  const { rows } = await client.query<{
    id: string;
    from_participant_id: string;
    to_participant_id: string;
    stay_co_organizer: boolean;
    created_at: Date;
    expires_at: Date;
    holds_outgoing_key: boolean;
  }>(
    `select o.id, o.from_participant_id, o.to_participant_id, o.stay_co_organizer, o.created_at, o.expires_at,
            (o.outgoing_private_key_by_password is not null) as holds_outgoing_key
       from organizer_handover_offers o
      where o.initiative_id = $1
        and o.status = 'offered'
        and o.expires_at > now()
        and ${MAKER_STILL_HOLDS_THE_KEY}`,
    [initiativeId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    fromParticipantId: row.from_participant_id,
    toParticipantId: row.to_participant_id,
    stayCoOrganizer: row.stay_co_organizer,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    holdsOutgoingKey: row.holds_outgoing_key,
  };
}

export async function handoverCandidates(
  client: Queryable,
  initiativeId: string,
): Promise<Array<{ participantId: string; handle: string; usernameEnc: Buffer | null }>> {
  const { rows } = await client.query<{ id: string; handle: string; username_enc: Buffer | null }>(
    `select id, handle, username_enc from participants
      where initiative_id = $1 and co_organizer_state = 'accepted' and not is_organizer
      order by id`,
    [initiativeId],
  );
  return rows.map((row) => ({ participantId: row.id, handle: row.handle, usernameEnc: row.username_enc }));
}

export type CreateOfferOutcome =
  | { ok: true; offer: LiveHandoverOffer }
  | { ok: false; reason: 'not_a_co_organizer' | 'already_offered' | 'display_name_required' | 'no_organizer_seat' };

// Records an offer, only from a live organizer credential, only to an accepted co-organizer, and only if
// the organizer has a display name, which the new password signs in with. One live offer per group.
export async function createHandoverOffer(
  client: PoolClient,
  params: {
    initiativeId: string;
    fromCredentialId: string;
    toHandle: string;
    stayCoOrganizer: boolean;
    outgoingPasswordHash: string;
    outgoingKey?: { salt: string; privateKeyByPassword: string; secondByPassword?: string } | null;
  },
): Promise<CreateOfferOutcome> {
  await settleDeadHandoverOffers(client, params.initiativeId);

  const { rows: seat } = await client.query<{ participant_id: string | null; has_name: boolean; auth_generation: number }>(
    `select oc.participant_id,
            (case when $3::boolean then p.username_hash_digest else p.username_digest end) is not null as has_name,
            oc.auth_generation
       from organizer_credentials oc
       left join participants p on p.id = oc.participant_id and p.is_organizer
      where oc.id = $1 and oc.initiative_id = $2 and oc.revoked_at is null`,
    [params.fromCredentialId, params.initiativeId, Boolean(params.outgoingKey)],
  );
  const fromParticipantId = seat[0]?.participant_id ?? null;
  if (!fromParticipantId) return { ok: false, reason: 'no_organizer_seat' };
  if (!seat[0]!.has_name) return { ok: false, reason: 'display_name_required' };

  const { rows: target } = await client.query<{ id: string }>(
    `select id from participants
      where initiative_id = $1 and handle = $2 and co_organizer_state = 'accepted' and not is_organizer`,
    [params.initiativeId, params.toHandle],
  );
  const toParticipantId = target[0]?.id ?? null;
  if (!toParticipantId) return { ok: false, reason: 'not_a_co_organizer' };

  try {
    const { rows } = await client.query<{ id: string; created_at: Date; expires_at: Date }>(
      `insert into organizer_handover_offers
         (initiative_id, from_credential_id, from_auth_generation, from_participant_id, to_participant_id,
          stay_co_organizer, outgoing_password_hash, expires_at, outgoing_password_salt, outgoing_private_key_by_password)
       values ($1, $2, $3, $4, $5, $6, $7, now() + ($8 || ' days')::interval, $9, $10)
       returning id, created_at, expires_at`,
      [
        params.initiativeId,
        params.fromCredentialId,
        seat[0]!.auth_generation,
        fromParticipantId,
        toParticipantId,
        params.stayCoOrganizer,
        params.outgoingPasswordHash,
        String(HANDOVER_OFFER_DAYS),
        params.outgoingKey?.salt ?? null,
        params.outgoingKey?.privateKeyByPassword ?? null,
      ],
    );
    const row = rows[0]!;
    await keepPendingSecondHalf(client, fromParticipantId, params.outgoingKey?.secondByPassword);
    return {
      ok: true,
      offer: {
        id: row.id,
        fromParticipantId,
        toParticipantId,
        stayCoOrganizer: params.stayCoOrganizer,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        holdsOutgoingKey: Boolean(params.outgoingKey),
      },
    };
  } catch (err) {
    if ((err as { code?: string }).code === '23505') return { ok: false, reason: 'already_offered' };
    throw err;
  }
}

// Withdrawing or declining clears the password and key the offer held. Only the named co-organizer can
// decline.
export async function withdrawHandoverOffer(client: Queryable, initiativeId: string): Promise<boolean> {
  const { rowCount } = await client.query(
    `update organizer_handover_offers
        set status = 'withdrawn', outgoing_password_hash = null, outgoing_password_salt = null, outgoing_private_key_by_password = null, decided_at = now()
      where initiative_id = $1 and status = 'offered'`,
    [initiativeId],
  );
  return (rowCount ?? 0) > 0;
}

export async function declineHandoverOffer(
  client: Queryable,
  initiativeId: string,
  successorParticipantId: string,
): Promise<boolean> {
  const { rowCount } = await client.query(
    `update organizer_handover_offers
        set status = 'declined', outgoing_password_hash = null, outgoing_password_salt = null, outgoing_private_key_by_password = null, decided_at = now()
      where initiative_id = $1 and status = 'offered' and to_participant_id = $2`,
    [initiativeId, successorParticipantId],
  );
  return (rowCount ?? 0) > 0;
}

export type AcceptRefusal =
  | 'nothing_offered'
  | 'not_for_you'
  | 'frozen'
  | 'closing'
  | 'display_name_required'
  | 'not_a_co_organizer'
  | 'key_mismatch'
  | 'session_superseded';

export type AcceptOutcome =
  | {
      ok: true;
      result: {
        organizerKey: string | null;
        recoveryCode: string | null;
        formerOrganizerParticipantId: string;
        retiredCredentialId: string;
      };
    }
  | { ok: false; reason: AcceptRefusal };

// Acceptance moves the seat in one transaction. It is refused while the group is closing, frozen or under
// a legal hold, or once its maker's credential has changed. The offer's password and key go to the
// outgoing organizer's member row, and the successor gets a new organizer credential.
export async function acceptHandoverOffer(
  pool: Pool,
  initiativeId: string,
  successorParticipantId: string,
  callerAuthGeneration: number,
  organizerCredential: OrganizerKeys,
  km: AnswerKeyManager,
): Promise<AcceptOutcome> {
  const secrets = await organizerSecretsFromBrowser(organizerCredential);

  const client = await pool.connect();
  try {
    await client.query('begin');

    if (!(await lockInitiativeForTransfer(client, initiativeId))) {
      await client.query('rollback');
      return { ok: false, reason: 'closing' };
    }
    await lockSittingOrganizer(client, initiativeId);

    const { rows: consumed } = await client.query<{
      id: string;
      from_participant_id: string;
      from_credential_id: string;
      stay_co_organizer: boolean;
      outgoing_password_hash: string | null;
      outgoing_password_salt: string | null;
      outgoing_private_key_by_password: string | null;
    }>(
      `update organizer_handover_offers o
          set status = 'accepted', outgoing_password_hash = null, outgoing_password_salt = null, outgoing_private_key_by_password = null, decided_at = now()
         from (
           select live_offer.id, live_offer.outgoing_password_hash as hash,
                  live_offer.outgoing_password_salt as salt, live_offer.outgoing_private_key_by_password as locked
             from organizer_handover_offers live_offer
             join organizer_credentials oc on oc.id = live_offer.from_credential_id
            where live_offer.initiative_id = $1 and live_offer.status = 'offered'
              and oc.revoked_at is null
              and oc.auth_generation = live_offer.from_auth_generation
              and live_offer.outgoing_password_salt is not null
            for update
         ) live
        where o.id = live.id
          and o.to_participant_id = $2
          and o.expires_at > now()
          and not exists (
            select 1 from initiatives i where i.id = $1 and (i.frozen or i.legal_hold)
          )
        returning o.id, o.from_participant_id, o.from_credential_id, o.stay_co_organizer,
                  live.hash as outgoing_password_hash, live.salt as outgoing_password_salt,
                  live.locked as outgoing_private_key_by_password`,
      [initiativeId, successorParticipantId],
    );
    const offer = consumed[0];
    if (!offer) {
      const { rows: live } = await client.query<{ to_participant_id: string; held: boolean; usable: boolean }>(
        `select o.to_participant_id,
                exists (select 1 from initiatives i where i.id = $1 and (i.frozen or i.legal_hold)) as held,
                (o.expires_at > now() and ${MAKER_STILL_HOLDS_THE_KEY}) as usable
           from organizer_handover_offers o
          where o.initiative_id = $1 and o.status = 'offered'`,
        [initiativeId],
      );
      await client.query('rollback');
      const row = live[0];
      if (!row || !row.usable) return { ok: false, reason: 'nothing_offered' };
      if (row.to_participant_id !== successorParticipantId) return { ok: false, reason: 'not_for_you' };
      if (row.held) return { ok: false, reason: 'frozen' };
      return { ok: false, reason: 'nothing_offered' };
    }

    const formerOrganizerId = await demoteSittingOrganizer(client, initiativeId, successorParticipantId, km, {
      memberPasswordHash: offer.outgoing_password_hash,
      memberKey: offer.outgoing_password_salt && offer.outgoing_private_key_by_password
        ? { salt: offer.outgoing_password_salt, privateKeyByPassword: offer.outgoing_private_key_by_password }
        : null,
      stayCoOrganizer: offer.stay_co_organizer,
    });
    if (formerOrganizerId === null) {
      const { rows: maker } = await client.query<{ nameless: boolean }>(
        'select username_hash_digest is null as nameless from participants where id = $1 and is_organizer',
        [offer.from_participant_id],
      );
      await client.query('rollback');
      return { ok: false, reason: maker[0]?.nameless ? 'display_name_required' : 'nothing_offered' };
    }
    if (formerOrganizerId !== offer.from_participant_id) {
      await client.query('rollback');
      return { ok: false, reason: 'nothing_offered' };
    }

    const promoted = await promoteAndReissueCredential(
      client,
      initiativeId,
      successorParticipantId,
      callerAuthGeneration,
      secrets,
    );
    if (!promoted.ok) {
      await client.query('rollback');
      return { ok: false, reason: promoted.reason === 'nothing_pending' ? 'nothing_offered' : promoted.reason };
    }
    if (promoted.retiredCredentialId !== offer.from_credential_id) {
      await client.query('rollback');
      return { ok: false, reason: 'nothing_offered' };
    }

    await client.query('commit');
    return {
      ok: true,
      result: {
        organizerKey: secrets.organizerKey,
        recoveryCode: secrets.recoveryCode,
        formerOrganizerParticipantId: formerOrganizerId,
        retiredCredentialId: promoted.retiredCredentialId,
      },
    };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
