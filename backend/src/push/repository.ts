// Web Push subscriptions, one row per device a member or organizer turned notifications on for: its
// endpoint and keys encrypted under the contact key, a SHA-256 hash of the endpoint, and the device's
// language.
import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { lockHoldVsPushPrune } from '../initiatives/repository.js';

type Queryable = Pool | PoolClient;

export type PushOwnerRole = 'participant' | 'organizer';

export interface PushSubjectKey {
  initiativeId: string;
  ownerRole: PushOwnerRole;
  participantId: string | null;
}

export function hashEndpoint(endpoint: string): string {
  return createHash('sha256').update(endpoint).digest('hex');
}

export const MAX_PUSH_DEVICES_PER_SUBJECT = 10;

const PUSH_CAP_LOCK_NAMESPACE = 802_111;

async function deleteByHash(client: Queryable, key: PushSubjectKey, endpointHash: string): Promise<number> {
  const { rowCount } =
    key.ownerRole === 'participant'
      ? await client.query('delete from push_subscriptions where participant_id = $1 and endpoint_hash = $2', [
          key.participantId,
          endpointHash,
        ])
      : await client.query(
          "delete from push_subscriptions where initiative_id = $1 and owner_role = 'organizer' and endpoint_hash = $2",
          [key.initiativeId, endpointHash],
        );
  return rowCount ?? 0;
}

async function evictOldestBeyondCap(client: Queryable, key: PushSubjectKey, keep: number): Promise<void> {
  if (key.ownerRole === 'participant') {
    await client.query(
      `delete from push_subscriptions
       where id in (
         select id from push_subscriptions where participant_id = $1
         order by created_at desc, id desc offset $2
       )`,
      [key.participantId, keep],
    );
  } else {
    await client.query(
      `delete from push_subscriptions
       where id in (
         select id from push_subscriptions where initiative_id = $1 and owner_role = 'organizer'
         order by created_at desc, id desc offset $2
       )`,
      [key.initiativeId, keep],
    );
  }
}

// Saves a device's subscription in one transaction, replacing that device's earlier one and keeping at
// most ten per member by removing the oldest.
export async function savePushSubscription(
  client: Queryable,
  key: PushSubjectKey,
  input: {
    endpointHash: string;
    subscriptionEnc: Buffer;
    notifyLang: string | null;
  },
): Promise<void> {
  const subjectLockKey = key.ownerRole === 'participant' ? `push:p:${key.participantId}` : `push:o:${key.initiativeId}`;
  await client.query(`select pg_advisory_xact_lock(${PUSH_CAP_LOCK_NAMESPACE}, hashtext($1))`, [subjectLockKey]);
  await deleteByHash(client, key, input.endpointHash);
  await evictOldestBeyondCap(client, key, MAX_PUSH_DEVICES_PER_SUBJECT - 1);
  await client.query(
    `insert into push_subscriptions (initiative_id, participant_id, owner_role, endpoint_hash, subscription_enc, notify_lang)
     values ($1, $2, $3, $4, $5, $6)`,
    [key.initiativeId, key.participantId, key.ownerRole, input.endpointHash, input.subscriptionEnc, input.notifyLang],
  );
}

export async function deletePushSubscription(
  client: Queryable,
  key: PushSubjectKey,
  endpointHash: string,
): Promise<boolean> {
  return (await deleteByHash(client, key, endpointHash)) > 0;
}

// The notification sender's lookup for a test notification, by group and endpoint hash, never by member.
export async function findPushSubscriptionByEndpointHash(
  client: Queryable,
  params: { initiativeId: string; endpointHash: string },
): Promise<PushSubscriptionRow | null> {
  const { rows } = await client.query<RawRow>(
    `select ps.id, ps.endpoint_hash, ps.subscription_enc, ps.initiative_id, ps.owner_role, ps.notify_lang, i.contact_dek_ref
     from push_subscriptions ps
     join initiatives i on i.id = ps.initiative_id
     where ps.initiative_id = $1 and ps.endpoint_hash = $2`,
    [params.initiativeId, params.endpointHash],
  );
  const r = rows[0];
  return r
    ? {
        id: r.id,
        endpointHash: r.endpoint_hash,
        subscriptionEnc: r.subscription_enc,
        contactDekRef: r.contact_dek_ref,
        initiativeId: r.initiative_id,
        ownerRole: r.owner_role,
        notifyLang: r.notify_lang,
      }
    : null;
}

export async function callerOwnsEndpoint(
  client: Queryable,
  key: PushSubjectKey,
  endpointHash: string,
): Promise<boolean> {
  const { rows } =
    key.ownerRole === 'participant'
      ? await client.query(
          'select 1 from push_subscriptions where participant_id = $1 and endpoint_hash = $2',
          [key.participantId, endpointHash],
        )
      : await client.query(
          "select 1 from push_subscriptions where initiative_id = $1 and owner_role = 'organizer' and endpoint_hash = $2",
          [key.initiativeId, endpointHash],
        );
  return rows.length > 0;
}

export async function countPushSubscriptions(client: Queryable, key: PushSubjectKey): Promise<number> {
  const { rows } =
    key.ownerRole === 'participant'
      ? await client.query<{ count: number }>(
          'select count(*)::int as count from push_subscriptions where participant_id = $1',
          [key.participantId],
        )
      : await client.query<{ count: number }>(
          "select count(*)::int as count from push_subscriptions where initiative_id = $1 and owner_role = 'organizer'",
          [key.initiativeId],
        );
  return Number(rows[0]?.count ?? 0);
}

export interface PushSubscriptionRow {
  notifyLang: string | null;
  id: string;
  endpointHash: string;
  subscriptionEnc: Buffer;
  contactDekRef: string;
  initiativeId: string;
  ownerRole: PushOwnerRole;
}

interface RawRow {
  id: string;
  endpoint_hash: string;
  subscription_enc: Buffer;
  contact_dek_ref: string;
  initiative_id: string;
  owner_role: PushOwnerRole;
  notify_lang: string | null;
}

// The subscriptions the notification sender sends to, by group and role, or every one for an operator
// broadcast, never those of a closing group but for that group's own closure notice. No member id is read.
export async function listPushSubscriptionsForRecipients(
  client: Queryable,
  opts: { initiativeId?: string; participants: boolean; organizer: boolean; includeClosing?: boolean },
): Promise<PushSubscriptionRow[]> {
  const roles: PushOwnerRole[] = [];
  if (opts.participants) roles.push('participant');
  if (opts.organizer) roles.push('organizer');
  if (roles.length === 0) return [];

  const params: unknown[] = [roles];
  let where = opts.includeClosing && opts.initiativeId ? 'ps.owner_role = any($1)' : "ps.owner_role = any($1) and i.status <> 'closing'";
  if (opts.initiativeId) {
    where += ' and ps.initiative_id = $2';
    params.push(opts.initiativeId);
  }
  const { rows } = await client.query<RawRow>(
    `select ps.id, ps.endpoint_hash, ps.subscription_enc, ps.initiative_id, ps.owner_role, ps.notify_lang, i.contact_dek_ref
     from push_subscriptions ps
     join initiatives i on i.id = ps.initiative_id
     where ${where}`,
    params,
  );
  return rows.map((r) => ({
    id: r.id,
    endpointHash: r.endpoint_hash,
    subscriptionEnc: r.subscription_enc,
    contactDekRef: r.contact_dek_ref,
    initiativeId: r.initiative_id,
    ownerRole: r.owner_role,
    notifyLang: r.notify_lang,
  }));
}

// Removes a subscription the push service reported gone, unless the group is frozen or under a legal hold.
export async function deletePushSubscriptionById(pool: Pool, id: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows } = await client.query<{ initiative_id: string }>(
      'select initiative_id from push_subscriptions where id = $1',
      [id],
    );
    const initiativeId = rows[0]?.initiative_id;
    if (initiativeId) {
      await lockHoldVsPushPrune(client, initiativeId);
      await client.query(
        `delete from push_subscriptions ps
         where ps.id = $1
           and not exists (select 1 from initiatives i where i.id = ps.initiative_id and (i.frozen or i.legal_hold))`,
        [id],
      );
    }
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
