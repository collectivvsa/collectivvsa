// Moving the organizer seat, for path C and the direct handover, in one transaction: the old credential is
// retired, the incoming co-organizer gets a new one, and the outgoing organizer becomes a member, taking
// what was theirs (posts, reports, support thread, devices, private bookmarks, contact).
import type { Pool, PoolClient } from 'pg';
import { hashSignIn, type OrganizerKeys } from './e2eeCredential.js';
import { claimReissue, RECLAIM_WINDOW_MS, type ClaimOutcome } from './organizerKeyReissue.js';
import { REFRESH_ROTATION_LOCK_NS, revokeAllForSubject, takeSubjectLock } from './session.js';
import { forgetRecoveryRequestsForSubject } from './recoveryRequests.js';
import { answerSeat, seatLink, type AnswerKeyManager } from '../participants/answerLink.js';
import { keepSecondHalf, promotePendingSecondHalf, type SecondHalfGiven } from '../secondKeys/repository.js';

export const RECLAIM_COOLDOWN_MS = 60 * 1000;

export interface TransferResult {
  organizerKey: string | null;
  recoveryCode: string | null;
  formerOrganizerParticipantId: string | null;
  retiredCredentialId: string;
}

export type TransferRefusal =
  | Extract<ClaimOutcome, { ok: false }>['reason']
  | 'not_a_co_organizer'
  | 'session_superseded'
  | 'closing'
  | 'key_mismatch';

export type TransferOutcome =
  | { ok: true; result: TransferResult }
  | { ok: false; reason: TransferRefusal };

// Every transfer first locks the group row, and is refused once a close has been requested.
export async function lockInitiativeForTransfer(client: PoolClient, initiativeId: string): Promise<boolean> {
  const { rows } = await client.query<{ closing: boolean }>(
    `select (close_requested_at is not null or status = 'closing') as closing
       from initiatives where id = $1 for share`,
    [initiativeId],
  );
  return rows[0] !== undefined && !rows[0].closing;
}

export async function lockSittingOrganizer(client: PoolClient, initiativeId: string): Promise<void> {
  const { rows } = await client.query<{ id: string }>('select id from organizer_credentials where initiative_id = $1 and revoked_at is null', [initiativeId]);
  if (rows[0]) await takeSubjectLock(client, 'organizer', rows[0].id);
}

export interface MintedOrganizerSecrets {
  organizerKey: string | null;
  keyHash: string;
  recoveryCode: string | null;
  recoverySelector: string;
  recoveryVerifierHash: string;
  browserMade?: {
    publicKey: string;
    privateKeyByKey: string;
    privateKeyByRecovery: string;
    second: SecondHalfGiven | null;
    secondByKey: string | undefined;
    secondByRecovery: string | undefined;
  } | null;
}

export async function organizerSecretsFromBrowser(credential: OrganizerKeys): Promise<MintedOrganizerSecrets> {
  return {
    organizerKey: null,
    keyHash: await hashSignIn(credential.signIn),
    recoveryCode: null,
    recoverySelector: credential.recovery.selector,
    recoveryVerifierHash: await hashSignIn(credential.recovery.signIn),
    browserMade: {
      publicKey: credential.publicKey,
      privateKeyByKey: credential.privateKeyByKey,
      privateKeyByRecovery: credential.recovery.privateKeyByRecovery,
      second: credential.second ?? null,
      secondByKey: credential.secondByKey,
      secondByRecovery: credential.recovery.secondByRecovery,
    },
  };
}

export interface DemotionOptions {
  memberPasswordHash?: string | null;
  memberKey?: { salt: string; privateKeyByPassword: string } | null;
  stayCoOrganizer?: boolean;
}

// The outgoing half. A direct handover installs the member password chosen with the offer, which moves the
// generation and ends that member's earlier sessions. Path C leaves the member row's login as it was.
export async function demoteSittingOrganizer(
  client: PoolClient,
  initiativeId: string,
  incomingParticipantId: string,
  km: AnswerKeyManager,
  options: DemotionOptions = {},
): Promise<string | null> {
  const memberPasswordHash = options.memberPasswordHash ?? null;
  if (memberPasswordHash !== null) {
    const { rows: sitting } = await client.query<{ id: string }>(
      'select id from participants where initiative_id = $1 and is_organizer and id <> $2',
      [initiativeId, incomingParticipantId],
    );
    if (sitting[0]) {
      await client.query(`select pg_advisory_xact_lock(${REFRESH_ROTATION_LOCK_NS}, hashtext($1))`, [
        `participant:${sitting[0].id}`,
      ]);
    }
  }
  const { rows: formerRows } = await client.query<{ id: string }>(
    `update participants
        set is_organizer = false,
            former_organizer_at = now(),
            password_hash = coalesce($3::text, password_hash),
            password_salt = case when $3::text is null then password_salt else $5::text end,
            private_key_by_password = case when $3::text is null then private_key_by_password else $6::text end,
            recovery_selector = case when ($3::text is not null and ($5::text is not null) <> (private_key_by_recovery is not null) and recovery_verifier_hash is not null) then null else recovery_selector end,
            recovery_verifier_hash = case when ($3::text is not null and ($5::text is not null) <> (private_key_by_recovery is not null) and recovery_verifier_hash is not null) then null else recovery_verifier_hash end,
            private_key_by_recovery = case when ($3::text is not null and ($5::text is not null) <> (private_key_by_recovery is not null) and recovery_verifier_hash is not null) then null else private_key_by_recovery end,
            spent_recovery_selector = case when ($3::text is not null and ($5::text is not null) <> (private_key_by_recovery is not null) and recovery_verifier_hash is not null) then null else spent_recovery_selector end,
            spent_recovery_verifier_hash = case when ($3::text is not null and ($5::text is not null) <> (private_key_by_recovery is not null) and recovery_verifier_hash is not null) then null else spent_recovery_verifier_hash end,
            spent_recovery_at = case when ($3::text is not null and ($5::text is not null) <> (private_key_by_recovery is not null) and recovery_verifier_hash is not null) then null else spent_recovery_at end,
            recovery_code_acknowledged = case when ($3::text is not null and ($5::text is not null) <> (private_key_by_recovery is not null) and recovery_verifier_hash is not null) then false else recovery_code_acknowledged end,
            auth_generation = case when $3::text is null then auth_generation else auth_generation + 1 end,
            co_organizer_state = case when $4::boolean then 'accepted' else co_organizer_state end,
            co_organizer_decided_at = case when $4::boolean then now() else co_organizer_decided_at end
      where initiative_id = $1 and is_organizer and id <> $2
        and ($3::text is null or username_hash_digest is not null)
        and ($3::text is null or $5::text is not null)
      returning id`,
    [
      initiativeId,
      incomingParticipantId,
      memberPasswordHash,
      options.stayCoOrganizer === true,
      options.memberKey?.salt ?? null,
      options.memberKey?.privateKeyByPassword ?? null,
    ],
  );
  const formerOrganizerId = formerRows[0]?.id ?? null;

  if (formerOrganizerId && memberPasswordHash !== null) {
    await promotePendingSecondHalf(client, formerOrganizerId);
    await revokeAllForSubject(client, 'participant', formerOrganizerId);
  }

  if (formerOrganizerId) {
    // The organizer contact moves to their member row and is cleared from the seat, through a database
    // function that returns nothing, so the web server moves the encrypted values without reading them.
    await client.query('select cva_move_organizer_contact_to_member($1, $2)', [
      formerOrganizerId,
      initiativeId,
    ]);

    // Their organizer posts, and reports about them, are stamped with their own member ID so they stay
    // theirs. Announcements that record who posted them are left alone.
    await client.query(
      `update posts set author_participant_id = $1
        where initiative_id = $2 and author_type = 'organizer' and author_participant_id is null
          and not actor_recorded`,
      [formerOrganizerId, initiativeId],
    );
    await client.query(
      `update reports set author_participant_id = $1, author_identified = true
        where initiative_id = $2 and author_ref is null and author_participant_id is null
          and not author_identified`,
      [formerOrganizerId, initiativeId],
    );
    // Their support thread, devices and private bookmarks move to them too, so the next organizer does not
    // inherit them. Bookmarks shared with the whole group stay with the group.
    const { rows: orgRows } = await client.query<{ handle: string }>(
      `select handle from support_conversations
        where initiative_id = $1 and owner_role = 'organizer' and kind = 'member'`,
      [initiativeId],
    );
    const orgHandle = orgRows[0]?.handle ?? null;
    if (orgHandle) {
      const formerSeat = await answerSeat(client, km, formerOrganizerId);
      const formerLink = formerSeat ? seatLink(formerSeat, 'support', 'member') : null;
      const { rows: otherRows } = await client.query<{ handle: string }>(
        `select handle from support_conversations
          where kind = 'member' and handle <> $1 and author_link = $2`,
        [orgHandle, formerLink],
      );
      const other = otherRows[0]?.handle ?? null;
      if (other === null) {
        await client.query(
          `update support_conversations
              set author_link = coalesce(author_link, $1),
                  owner_role = 'participant'
            where handle = $2`,
          [formerLink, orgHandle],
        );
      } else {
        await client.query('update support_messages set handle = $1 where handle = $2', [other, orgHandle]);
        await client.query(
          `update support_notes set handle = $1
            where handle = $2 and not exists (select 1 from support_notes where handle = $1)`,
          [other, orgHandle],
        );
        await client.query('delete from support_conversations where handle = $1', [orgHandle]);
      }
    }
    await client.query(
      `delete from push_subscriptions s
        where s.initiative_id = $2 and s.owner_role = 'organizer'
          and exists (select 1 from push_subscriptions mine
                       where mine.participant_id = $1 and mine.endpoint_hash = s.endpoint_hash)`,
      [formerOrganizerId, initiativeId],
    );
    await client.query(
      `update push_subscriptions set owner_role = 'participant', participant_id = $1
        where initiative_id = $2 and owner_role = 'organizer'`,
      [formerOrganizerId, initiativeId],
    );
    const { rows: seatBookmarks } = await client.query<{ post_id: string }>(
      `select b.post_id from post_bookmarks b join posts p on p.id = b.post_id
        where p.initiative_id = $1 and b.scope = 'private' and b.owner_role = 'organizer'`,
      [initiativeId],
    );
    const formerSeat = seatBookmarks.length > 0 ? await answerSeat(client, km, formerOrganizerId) : null;
    const moved = formerSeat ? seatBookmarks.map((r) => ({ postId: r.post_id, link: seatLink(formerSeat, 'bookmark', r.post_id) })) : [];
    await client.query(
      `delete from post_bookmarks b
        using posts p
        where b.post_id = p.id and p.initiative_id = $1
          and b.scope = 'private' and b.owner_role = 'organizer'
          and exists (select 1 from post_bookmarks mine
                       where mine.post_id = b.post_id and mine.owner_role = 'participant'
                         and mine.owner_link = any($2::text[]))`,
      [initiativeId, moved.map((m) => m.link)],
    );
    await client.query(
      `update post_bookmarks b
          set owner_role = 'participant', owner_link = v.link
         from posts p, unnest($2::uuid[], $3::text[]) as v(post_id, link)
        where b.post_id = p.id and p.initiative_id = $1 and b.post_id = v.post_id
          and b.scope = 'private' and b.owner_role = 'organizer'`,
      [initiativeId, moved.map((m) => m.postId), moved.map((m) => m.link)],
    );
    if (moved.length > 0) await client.query('update participants set bookmark_posts_enc = null where id = $1', [formerOrganizerId]);
  }

  // Any other open offer or path C request against the seat ends, and an offer's password and key are
  // cleared.
  await client.query(
    `update organizer_handover_offers
        set status = 'withdrawn', outgoing_password_hash = null, outgoing_password_salt = null, outgoing_private_key_by_password = null, decided_at = now()
      where initiative_id = $1 and status = 'offered'`,
    [initiativeId],
  );
  await client.query(
    `update organizer_key_reissues set status = 'cancelled', decided_at = now()
      where initiative_id = $1 and status in ('requested', 'approved')`,
    [initiativeId],
  );

  return formerOrganizerId;
}

export type PromotionOutcome =
  | { ok: true; retiredCredentialId: string }
  | { ok: false; reason: 'not_a_co_organizer' | 'session_superseded' | 'nothing_pending' | 'key_mismatch' };

// The incoming half: refused unless the person is still an accepted co-organizer at their token's
// generation. The old credential is retired and its sessions revoked, and the new one is stored as the
// browser made it.
export async function promoteAndReissueCredential(
  client: PoolClient,
  initiativeId: string,
  incomingParticipantId: string,
  callerAuthGeneration: number,
  secrets: MintedOrganizerSecrets,
): Promise<PromotionOutcome> {
  const { rows: promoted } = await client.query<{ id: string }>(
    `update participants
        set is_organizer = true,
            co_organizer_state = 'none',
            co_organizer_decided_at = now(),
            former_organizer_at = null,
            public_key = coalesce(public_key, $4::text)
      where id = $1
        and initiative_id = $2
        and co_organizer_state = 'accepted'
        and not is_organizer
        and auth_generation = $3
        and ($4::text is null or public_key is null or public_key = $4::text)
      returning id`,
    [incomingParticipantId, initiativeId, callerAuthGeneration, secrets.browserMade?.publicKey ?? null],
  );
  if (!promoted[0]) {
    const { rows: current } = await client.query<{ auth_generation: number; public_key: string | null }>(
      'select auth_generation, public_key from participants where id = $1 and initiative_id = $2',
      [incomingParticipantId, initiativeId],
    );
    const generation = current[0]?.auth_generation;
    if (generation !== undefined && generation !== callerAuthGeneration) {
      return { ok: false, reason: 'session_superseded' };
    }
    const browserKey = secrets.browserMade?.publicKey;
    if (browserKey && current[0]?.public_key && current[0].public_key !== browserKey) {
      return { ok: false, reason: 'key_mismatch' };
    }
    return { ok: false, reason: 'not_a_co_organizer' };
  }

  const { rows: sitting } = await client.query<{ id: string }>(
    'select id from organizer_credentials where initiative_id = $1 and revoked_at is null',
    [initiativeId],
  );
  if (sitting[0]) {
    await client.query(`select pg_advisory_xact_lock(${REFRESH_ROTATION_LOCK_NS}, hashtext($1))`, [
      `organizer:${sitting[0].id}`,
    ]);
  }
  const { rows: retired } = await client.query<{ id: string }>(
    `update organizer_credentials set revoked_at = now()
      where initiative_id = $1 and revoked_at is null
      returning id`,
    [initiativeId],
  );
  if (!retired[0]) {
    return { ok: false, reason: 'nothing_pending' };
  }
  // A retired credential keeps the organizer's locked private key only when they leave without a member
  // login, since only a return with the old key needs it.
  await client.query(
    `update organizer_credentials oc
          set private_key_by_key = null, private_key_by_recovery = null, recovery_selector = null, recovery_verifier_hash = null
         from participants p
        where oc.id = $1 and p.id = oc.participant_id and p.password_hash is not null`,
    [retired[0].id],
  );
  await client.query(
    `insert into organizer_credentials
       (initiative_id, key_hash, participant_id, recovery_selector, recovery_verifier_hash,
        key_scheme, private_key_by_key, private_key_by_recovery)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      initiativeId,
      secrets.keyHash,
      incomingParticipantId,
      secrets.recoverySelector,
      secrets.recoveryVerifierHash,
      'derived',
      secrets.browserMade?.privateKeyByKey ?? null,
      secrets.browserMade?.privateKeyByRecovery ?? null,
    ],
  );
  await keepSecondHalf(client, { participantId: incomingParticipantId, initiativeId }, secrets.browserMade?.second ?? null, {
    key: secrets.browserMade?.secondByKey, keyRecovery: secrets.browserMade?.secondByRecovery,
  });

  await revokeAllForSubject(client, 'organizer', retired[0].id);

  await forgetRecoveryRequestsForSubject(client, { participantId: incomingParticipantId });

  return { ok: true, retiredCredentialId: retired[0].id };
}

// Path C's claim: the request is consumed and both halves run, in one transaction.
export async function transferOrganizerToClaimant(
  pool: Pool,
  initiativeId: string,
  claimantParticipantId: string,
  callerAuthGeneration: number,
  organizerCredential: OrganizerKeys,
  km: AnswerKeyManager,
): Promise<TransferOutcome> {
  const secrets = await organizerSecretsFromBrowser(organizerCredential);

  const client = await pool.connect();
  try {
    await client.query('begin');

    if (!(await lockInitiativeForTransfer(client, initiativeId))) {
      await client.query('rollback');
      return { ok: false, reason: 'closing' };
    }
    await lockSittingOrganizer(client, initiativeId);

    const claimed = await claimReissue(client, initiativeId, claimantParticipantId);
    if (!claimed.ok) {
      await client.query('rollback');
      return { ok: false, reason: claimed.reason };
    }

    const formerOrganizerId = await demoteSittingOrganizer(client, initiativeId, claimantParticipantId, km);
    const promoted = await promoteAndReissueCredential(
      client,
      initiativeId,
      claimantParticipantId,
      callerAuthGeneration,
      secrets,
    );
    if (!promoted.ok) {
      await client.query('rollback');
      return { ok: false, reason: promoted.reason };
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

export type ReclaimOutcome =
  | { ok: true; result: { organizerKey: string | null; recoveryCode: string | null; credentialId: string } }
  | {
      ok: false;
      reason: 'no_recent_claim' | 'not_the_claimant' | 'no_live_credential' | 'just_sent' | 'session_superseded';
    };

// Within 30 minutes of a seat moving, the new organizer may install a fresh credential, in case the reply
// was lost. It needs their member session at the same generation, and ends the replaced credential's
// sessions.
export async function remintOrganizerKeyForClaimant(
  pool: Pool,
  initiativeId: string,
  claimantParticipantId: string,
  callerAuthGeneration: number,
  organizerCredential: OrganizerKeys,
): Promise<ReclaimOutcome> {
  const secrets = await organizerSecretsFromBrowser(organizerCredential);
  const { organizerKey, keyHash } = secrets;
  const recovery = { selector: secrets.recoverySelector, code: secrets.recoveryCode };
  const { recoveryVerifierHash } = secrets;

  const client = await pool.connect();
  try {
    await client.query('begin');

    const { rows: holdRows } = await client.query<{ held: boolean }>(
      'select (frozen or legal_hold) as held from initiatives where id = $1 for share',
      [initiativeId],
    );
    const held = holdRows[0]?.held ?? false;
    await lockSittingOrganizer(client, initiativeId);

    const { rows: claimRows } = await client.query<{
      id: string;
      claimant_id: string;
      cooling: boolean;
      decided_at: Date;
    }>(
      `select id,
              requested_by_participant_id as claimant_id,
              (reclaimed_at is not null
                and reclaimed_at > now() - ($3 || ' milliseconds')::interval) as cooling,
              decided_at
         from organizer_key_reissues
        where initiative_id = $1
          and status = 'claimed'
          and decided_at is not null
          and decided_at > now() - ($2 || ' milliseconds')::interval
        order by decided_at desc
        limit 1
        for update`,
      [initiativeId, String(RECLAIM_WINDOW_MS), String(RECLAIM_COOLDOWN_MS)],
    );
    const { rows: handoverRows } = await client.query<{
      id: string;
      claimant_id: string;
      cooling: boolean;
      decided_at: Date;
    }>(
      `select id,
              to_participant_id as claimant_id,
              (reclaimed_at is not null
                and reclaimed_at > now() - ($3 || ' milliseconds')::interval) as cooling,
              decided_at
         from organizer_handover_offers
        where initiative_id = $1
          and status = 'accepted'
          and decided_at is not null
          and decided_at > now() - ($2 || ' milliseconds')::interval
        order by decided_at desc
        limit 1
        for update`,
      [initiativeId, String(RECLAIM_WINDOW_MS), String(RECLAIM_COOLDOWN_MS)],
    );
    const candidates = [
      ...claimRows.map((row) => ({ ...row, source: 'organizer_key_reissues' as const })),
      ...handoverRows.map((row) => ({ ...row, source: 'organizer_handover_offers' as const })),
    ].sort((a, b) => b.decided_at.getTime() - a.decided_at.getTime());
    const claim = candidates[0];
    if (!claim) {
      await client.query('rollback');
      return { ok: false, reason: 'no_recent_claim' };
    }
    if (claim.claimant_id !== claimantParticipantId) {
      await client.query('rollback');
      return { ok: false, reason: 'not_the_claimant' };
    }
    const { rows: session } = await client.query<{ auth_generation: number }>(
      'select auth_generation from participants where id = $1 and initiative_id = $2 for update',
      [claimantParticipantId, initiativeId],
    );
    if (session[0]?.auth_generation !== callerAuthGeneration) {
      await client.query('rollback');
      return { ok: false, reason: 'session_superseded' };
    }
    if (claim.cooling) {
      await client.query('rollback');
      return { ok: false, reason: 'just_sent' };
    }

    const { rows: mine } = await client.query<{ id: string }>(
      `select id from organizer_credentials
        where initiative_id = $1 and participant_id = $2 and revoked_at is null`,
      [initiativeId, claimantParticipantId],
    );
    if (!mine[0]) {
      await client.query('rollback');
      return { ok: false, reason: 'no_live_credential' };
    }
    await client.query(`select pg_advisory_xact_lock(${REFRESH_ROTATION_LOCK_NS}, hashtext($1))`, [
      `organizer:${mine[0].id}`,
    ]);

    const { rows: swapped } = await client.query<{ id: string }>(
      `with swapped as (
         update organizer_credentials oc
          set key_hash = $3, recovery_selector = $4, recovery_verifier_hash = $5,
              auth_generation = auth_generation + 1,
              key_scheme = 'derived',
              private_key_by_key = $6::text,
              private_key_by_recovery = $7::text,
              spent_recovery_selector = null,
              spent_recovery_verifier_hash = null,
              spent_recovery_at = null
        where oc.initiative_id = $1
          and oc.participant_id = $2
          and oc.revoked_at is null
          and ($8::text is null or exists (
            select 1 from participants p
             where p.id = $2 and (p.public_key is null or p.public_key = $8::text or p.private_key_by_password is null)))
        returning oc.id, oc.participant_id
       ), keyed as (
         update participants p set public_key = $8::text
           from swapped
          where p.id = swapped.participant_id and $8::text is not null
            and (p.public_key is null or (p.private_key_by_password is null and p.public_key <> $8::text))
       )
       select id from swapped`,
      [
        initiativeId,
        claimantParticipantId,
        keyHash,
        recovery.selector,
        recoveryVerifierHash,
        secrets.browserMade?.privateKeyByKey ?? null,
        secrets.browserMade?.privateKeyByRecovery ?? null,
        secrets.browserMade?.publicKey ?? null,
      ],
    );
    if (!swapped[0]) {
      await client.query('rollback');
      return { ok: false, reason: 'no_live_credential' };
    }
    await keepSecondHalf(client, { participantId: claimantParticipantId, initiativeId }, secrets.browserMade?.second ?? null, {
      key: secrets.browserMade?.secondByKey, keyRecovery: secrets.browserMade?.secondByRecovery,
    });

    await revokeAllForSubject(client, 'organizer', swapped[0].id);

    if (claim.source === 'organizer_key_reissues') {
      await client.query('update organizer_key_reissues set reclaimed_at = now() where id = $1', [claim.id]);
    } else if (!held) {
      await client.query('update organizer_handover_offers set reclaimed_at = now() where id = $1', [claim.id]);
    }

    await client.query('commit');
    return {
      ok: true,
      result: { organizerKey, recoveryCode: recovery.code, credentialId: swapped[0].id },
    };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
