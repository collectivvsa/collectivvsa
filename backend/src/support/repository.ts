// Support threads: each member's own with the operators, follow-up questions to someone who reported a post, notices that
// a post was withheld, and each member's own with the labor organizers, which the operators do not read. Every message, and the
// operator's note on a thread, is encrypted with the group's content key.
import type { Pool, PoolClient } from 'pg';
import { adminAvatarRefSql } from '../admin/avatarRef.js';
import {
  answerLinkKey,
  answerSeat,
  conversationScope,
  ownersOfLinks,
  seatLink,
  type AnswerKeyManager,
  type ConversationScopeRow,
} from '../participants/answerLink.js';
import type { ReportReason } from '../reports/repository.js';

type Queryable = Pool | PoolClient;

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';

export type SupportSenderRole = 'member' | 'admin';
export type SupportOwnerRole = 'participant' | 'organizer';
export type StandingKind = 'member' | 'professional';

export interface SupportKeyManager extends AnswerKeyManager {
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
  unwrapDek(dekRef: string, wrapped: Buffer): Promise<string>;
}

// Each conversation names the member it belongs to by a keyed fingerprint scoped to that conversation, so
// one member's conversations share no value: the one with the operators, the one with labor
// organizers, each report's follow-up and each takedown case.
async function threadLink(client: Queryable, km: AnswerKeyManager, participantId: string | null, scope: string): Promise<string | null> {
  if (!participantId) return null;
  const seat = await answerSeat(client, km, participantId);
  return seat ? seatLink(seat, 'support', scope) : null;
}

export async function caseThreadLinks(client: Queryable, km: AnswerKeyManager, participantId: string | null): Promise<string[]> {
  if (!participantId) return [];
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return [];
  const { rows } = await client.query<ConversationScopeRow>(
    `select kind, report_handle, takedown_post_ref from support_conversations
      where initiative_id = $1 and kind in ('report', 'takedown') and author_link is not null`,
    [seat.initiativeId],
  );
  return rows.map((r) => seatLink(seat, 'support', conversationScope(r)));
}

export async function ownThreadLinks(client: Queryable, km: AnswerKeyManager, participantId: string | null): Promise<string[]> {
  const seat = participantId ? await answerSeat(client, km, participantId) : null;
  if (!seat) return [];
  return [seatLink(seat, 'support', 'member'), seatLink(seat, 'support', 'professional'), ...(await caseThreadLinks(client, km, participantId))];
}

// For the unread counts: the member's fingerprints for the two conversations they start themselves, and for
// the case conversations holding an answer their owner has not read, which is all an unread count needs.
export async function unreadThreadLinks(client: Queryable, km: AnswerKeyManager, participantId: string | null): Promise<string[]> {
  if (!participantId) return [];
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return [];
  const { rows } = await client.query<ConversationScopeRow>(
    `select c.kind, c.report_handle, c.takedown_post_ref from support_conversations c
      where c.initiative_id = $1 and c.kind in ('report', 'takedown') and c.author_link is not null
        and exists (select 1 from support_messages m
                     where m.handle = c.handle and m.sender_role = 'admin'
                       and m.created_at >= coalesce(c.member_read_at, to_timestamp(0)) + interval '1 millisecond')`,
    [seat.initiativeId],
  );
  return [seatLink(seat, 'support', 'member'), seatLink(seat, 'support', 'professional'), ...rows.map((r) => seatLink(seat, 'support', conversationScope(r)))];
}

async function linkForHandle(client: Queryable, km: AnswerKeyManager, handle: string, participantId: string | null): Promise<string | null> {
  const { rows } = await client.query<ConversationScopeRow>(
    'select kind, report_handle, takedown_post_ref from support_conversations where handle = $1',
    [handle],
  );
  return rows[0] ? threadLink(client, km, participantId, conversationScope(rows[0])) : null;
}

async function contentDekRefForInitiative(client: Queryable, initiativeId: string): Promise<string> {
  const { rows } = await client.query<{ content_dek_ref: string }>(
    'select content_dek_ref from initiatives where id = $1',
    [initiativeId],
  );
  const ref = rows[0]?.content_dek_ref;
  if (!ref) throw new Error('No content DEK ref for initiative');
  return ref;
}

// Finds a thread's group, or the group's content key, from the thread's handle. The operator routes
// run these on the web server's database role, since the operator console's role cannot link a handle
// to a group.
export async function getContentDekRefByHandle(client: Queryable, handle: string): Promise<string | null> {
  const { rows } = await client.query<{ content_dek_ref: string }>(
    'select i.content_dek_ref from support_conversations c join initiatives i on i.id = c.initiative_id where c.handle = $1',
    [handle],
  );
  return rows[0]?.content_dek_ref ?? null;
}

export async function getInitiativeIdByHandle(client: Queryable, handle: string): Promise<string | null> {
  const { rows } = await client.query<{ initiative_id: string }>(
    'select initiative_id from support_conversations where handle = $1',
    [handle],
  );
  return rows[0]?.initiative_id ?? null;
}

export interface SupportMessage {
  id: string;
  senderRole: SupportSenderRole;
  body: string;
  createdAt: string;
  adminDisplayName: string | null;
  adminAvatar: string | null;
  adminEmblemColor: string | null;
  editedAt: string | null;
}

export interface SupportMessageEnc {
  id: string;
  senderRole: SupportSenderRole;
  bodyEnc: Buffer;
  createdAt: string;
  adminDisplayName: string | null;
  adminAvatar: string | null;
  adminEmblemColor: string | null;
  editedAt: string | null;
  adminId: string | null;
}

export interface AdminSupportIdentity {
  id: string;
  displayName: string | null;
  avatar: string | null;
  emblemColor: string | null;
}

export interface SupportConversationSummary {
  handle: string;
  messageCount: number;
  lastAt: string;
  awaitingReply: boolean;
}

interface MessageRowEnc {
  id: string;
  sender_role: SupportSenderRole;
  body_enc: Buffer;
  created_at: Date;
  admin_display_name: string | null;
  admin_avatar: string | null;
  admin_emblem_color: string | null;
  edited_at: Date | null;
  admin_id: string | null;
}

interface InsertedRow {
  id: string;
  created_at: Date;
}

export const DEFAULT_THREAD_LIMIT = 100;
export const MAX_THREAD_LIMIT = 200;
export const DEFAULT_CONVERSATIONS_LIMIT = 100;
export const MAX_CONVERSATIONS_LIMIT = 200;

export interface ThreadCursor {
  createdAt: Date;
  id: string;
}

function toEnc(r: MessageRowEnc): SupportMessageEnc {
  return {
    id: r.id,
    senderRole: r.sender_role,
    bodyEnc: r.body_enc,
    createdAt: r.created_at.toISOString(),
    adminDisplayName: r.admin_display_name,
    adminAvatar: r.admin_avatar,
    adminEmblemColor: r.admin_emblem_color,
    editedAt: r.edited_at ? r.edited_at.toISOString() : null,
    adminId: r.admin_id,
  };
}

interface ConversationKey {
  initiativeId: string;
  ownerRole: SupportOwnerRole;
  participantId: string | null;
  viewerParticipantId?: string | null;
}

interface StandingKey extends ConversationKey {
  kind: StandingKind;
}

export async function conversationIsKind(client: Queryable, handle: string, kind: StandingKind): Promise<boolean> {
  const { rowCount } = await client.query('select 1 from support_conversations where handle = $1 and kind = $2', [handle, kind]);
  return (rowCount ?? 0) > 0;
}

// A member's own thread is found from their session, never from a handle the browser sends. A session
// that resolves to no member owns no thread.
export async function handleForViewer(client: Queryable, key: StandingKey, km: AnswerKeyManager): Promise<string | null> {
  return findConversationHandle(client, key, km);
}

async function findConversationHandle(client: Queryable, key: StandingKey, km: AnswerKeyManager): Promise<string | null> {
  const viewer = key.viewerParticipantId ?? key.participantId ?? null;
  if (!viewer) return null;
  const { rows: mine } = await client.query<{ handle: string }>(
    'select handle from support_conversations where kind = $2 and author_link = $1',
    [await threadLink(client, km, viewer, key.kind), key.kind],
  );
  if (mine[0]) return mine[0].handle;
  if (key.kind !== 'member' || key.ownerRole !== 'organizer') return null;
  const { rows } = await client.query<{ handle: string }>(
    `select handle from support_conversations
      where initiative_id = $1 and owner_role = 'organizer' and kind = 'member'
        and author_link is null`,
    [key.initiativeId],
  );
  return rows[0]?.handle ?? null;
}

// A member's own thread is made at their first message and always names the member who owns it.
export async function findOrCreateConversation(
  client: Queryable,
  key: StandingKey,
  km: Pick<SupportKeyManager, 'wrapDek' | 'deriveDekSubkey'>,
): Promise<string> {
  const owner = key.viewerParticipantId ?? key.participantId ?? null;
  if (!owner) throw new Error('A support conversation must name the member who owns it');
  const existing = await findConversationHandle(client, key, km);
  if (existing) return existing;
  const ownerLink = await threadLink(client, km, owner, key.kind);
  if (!ownerLink) throw new Error('A support conversation must name the member who owns it');
  const createdAtEnc = await km.wrapDek(await contentDekRefForInitiative(client, key.initiativeId), new Date().toISOString());
  try {
    const { rows } = await client.query<{ handle: string }>(
      `insert into support_conversations (initiative_id, author_link, owner_role, created_at_enc, kind)
       values ($1, $2, $3, $4, $5) returning handle`,
      [key.initiativeId, ownerLink, key.ownerRole, createdAtEnc, key.kind],
    );
    const handle = rows[0]?.handle;
    if (!handle) throw new Error('Failed to create support conversation');
    return handle;
  } catch (err) {
    if (typeof err === 'object' && err !== null && (err as { code?: string }).code === UNIQUE_VIOLATION) {
      const won = await findConversationHandle(client, key, km);
      if (won) return won;
    }
    throw err;
  }
}

// A member's message is encrypted with the group's content key before it is stored.
export async function sendMemberMessage(
  client: Queryable,
  key: StandingKey,
  body: string,
  km: SupportKeyManager,
): Promise<{ message: SupportMessage; startedWaiting: boolean }> {
  const handle = await findOrCreateConversation(client, key, km);
  const { rows: newest } = await client.query<{ sender_role: SupportSenderRole }>(
    'select sender_role from support_messages where handle = $1 order by created_at desc, id desc limit 1',
    [handle],
  );
  const startedWaiting = newest[0]?.sender_role !== 'member';
  const dekRef = await contentDekRefForInitiative(client, key.initiativeId);
  const bodyEnc = await km.wrapDek(dekRef, body);
  const { rows } = await client.query<InsertedRow>(
    `insert into support_messages (handle, sender_role, body_enc) values ($1, 'member', $2) returning id, created_at`,
    [handle, bodyEnc],
  );
  const row = rows[0];
  if (!row) throw new Error('Failed to insert support message');
  return {
    message: {
      id: row.id,
      senderRole: 'member',
      body,
      createdAt: row.created_at.toISOString(),
      adminDisplayName: null,
      adminAvatar: null,
      adminEmblemColor: null,
      editedAt: null,
    },
    startedWaiting,
  };
}

// A member may delete only their own messages in their own thread, never an operator's reply.
export async function deleteMemberMessage(client: Queryable, key: StandingKey, messageId: string, km: AnswerKeyManager): Promise<boolean> {
  const handle = await findConversationHandle(client, key, km);
  if (!handle) return false;
  const { rowCount } = await client.query(
    "delete from support_messages where id = $1 and handle = $2 and sender_role = 'member'",
    [messageId, handle],
  );
  return (rowCount ?? 0) > 0;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// One page of a thread, its messages still encrypted. An operator's reply carries that operator's
// current support name, avatar and emblem colour.
async function queryThreadPageEnc(
  client: Queryable,
  handle: string,
  opts?: { limit?: number; before?: ThreadCursor; after?: ThreadCursor },
): Promise<SupportMessageEnc[]> {
  const limit = opts?.limit ?? DEFAULT_THREAD_LIMIT;
  const params: unknown[] = [handle, limit];
  let keyset = '';
  const after = opts?.after && UUID_RE.test(opts.after.id) ? opts.after : undefined;
  if (!after && opts?.before && UUID_RE.test(opts.before.id)) {
    keyset = 'and (m.created_at < $3 or (m.created_at = $3 and m.id < $4))';
    params.push(opts.before.createdAt, opts.before.id);
  } else if (after) {
    keyset = 'and (m.created_at > $3 or (m.created_at = $3 and m.id > $4)) and m.id <> $4';
    params.push(after.createdAt, after.id);
  }
  const { rows } = await client.query<MessageRowEnc>(
    `select m.id, m.sender_role, m.body_enc, m.created_at, m.edited_at, m.admin_id,
            a.support_display_name as admin_display_name,
            ${adminAvatarRefSql('a')} as admin_avatar,
            a.support_emblem_color as admin_emblem_color
     from support_messages m
     left join admin_accounts a on a.id = m.admin_id
     where m.handle = $1 ${keyset}
     order by m.created_at ${after ? 'asc' : 'desc'}, m.id ${after ? 'asc' : 'desc'}
     limit $2`,
    params,
  );
  const page = rows.map(toEnc);
  return after ? page : page.reverse();
}

// A member may edit only their own messages, and an edit is marked with its time.
export async function editMemberMessage(
  client: Queryable,
  key: StandingKey,
  messageId: string,
  body: string,
  km: SupportKeyManager,
): Promise<SupportMessage | null> {
  const handle = await findConversationHandle(client, key, km);
  if (!handle) return null;
  const dekRef = await contentDekRefForInitiative(client, key.initiativeId);
  const bodyEnc = await km.wrapDek(dekRef, body);
  const { rows } = await client.query<InsertedRow & { edited_at: Date | null }>(
    `update support_messages set body_enc = $3, edited_at = now()
      where id = $1 and handle = $2 and sender_role = 'member'
      returning id, created_at, edited_at`,
    [messageId, handle, bodyEnc],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    senderRole: 'member',
    body,
    createdAt: row.created_at.toISOString(),
    adminDisplayName: null,
    adminAvatar: null,
    adminEmblemColor: null,
    editedAt: row.edited_at ? row.edited_at.toISOString() : null,
  };
}

// An operator may edit or delete only the replies they wrote. These run on the web server, which
// re-encrypts an edit, and the operator console's database role cannot change messages.
export async function editAdminReply(
  client: Queryable,
  handle: string,
  messageId: string,
  adminId: string,
  body: string,
  initiativeId: string,
  km: SupportKeyManager,
): Promise<boolean> {
  const dekRef = await contentDekRefForInitiative(client, initiativeId);
  const bodyEnc = await km.wrapDek(dekRef, body);
  const { rowCount } = await client.query(
    `update support_messages set body_enc = $4, edited_at = now()
      where id = $1 and handle = $2 and sender_role = 'admin' and admin_id = $3`,
    [messageId, handle, adminId, bodyEnc],
  );
  return (rowCount ?? 0) > 0;
}

export async function deleteAdminReply(
  client: Queryable,
  handle: string,
  messageId: string,
  adminId: string,
): Promise<boolean> {
  const { rowCount } = await client.query(
    `delete from support_messages
      where id = $1 and handle = $2 and sender_role = 'admin' and admin_id = $3`,
    [messageId, handle, adminId],
  );
  return (rowCount ?? 0) > 0;
}

// A member's own thread, decrypted for them, without any operator's account ID.
export async function getThreadForMember(
  client: Queryable,
  key: StandingKey,
  km: SupportKeyManager,
  opts?: { limit?: number; before?: ThreadCursor; after?: ThreadCursor },
): Promise<SupportMessage[]> {
  const handle = await findConversationHandle(client, key, km);
  if (!handle) return [];
  const [enc, dekRef] = await Promise.all([
    queryThreadPageEnc(client, handle, opts),
    contentDekRefForInitiative(client, key.initiativeId),
  ]);
  return Promise.all(
    enc.map(async (m) => ({
      id: m.id,
      senderRole: m.senderRole,
      body: await km.unwrapDek(dekRef, m.bodyEnc).catch(() => '[unavailable]'),
      createdAt: m.createdAt,
      adminDisplayName: m.adminDisplayName,
      adminAvatar: m.adminAvatar,
      adminEmblemColor: m.adminEmblemColor,
      editedAt: m.editedAt,
    })),
  );
}

// The console's inbox for one kind of conversation: threads by handle, with message counts, the last time and
// whether a reply is awaited. Report and takedown threads are read on their case instead.
export async function listConversationsForAdmin(
  client: Queryable,
  kind: StandingKind,
  opts?: { limit?: number; offset?: number },
): Promise<{ conversations: SupportConversationSummary[]; hasMore: boolean }> {
  const limit = opts?.limit ?? DEFAULT_CONVERSATIONS_LIMIT;
  const offset = opts?.offset ?? 0;
  const { rows } = await client.query<{ handle: string; message_count: string; last_at: Date; last_sender: SupportSenderRole }>(
    `select m.handle,
            count(*)::int as message_count,
            max(m.created_at) as last_at,
            (array_agg(m.sender_role order by m.created_at desc, m.id desc))[1] as last_sender
     from support_messages m
     join support_conversations c on c.handle = m.handle and c.kind = $3
     group by m.handle
     order by ((array_agg(m.sender_role order by m.created_at desc, m.id desc))[1] = 'member') desc,
              max(m.created_at) desc
     limit $1 offset $2`,
    [limit + 1, offset, kind],
  );
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    conversations: page.map((r) => ({
      handle: r.handle,
      messageCount: Number(r.message_count),
      lastAt: r.last_at.toISOString(),
      awaitingReply: r.last_sender === 'member',
    })),
    hasMore,
  };
}

// A thread for the operator, by handle, with its messages still encrypted.
export async function getThreadByHandle(
  client: Queryable,
  handle: string,
  opts?: { limit?: number; before?: ThreadCursor; after?: ThreadCursor },
): Promise<SupportMessageEnc[]> {
  return queryThreadPageEnc(client, handle, opts);
}

export async function countConversationsAwaitingReply(client: Queryable, kind: StandingKind): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    `select count(*)::int as count from (
       select (array_agg(m.sender_role order by m.created_at desc, m.id desc))[1] as last_sender
       from support_messages m
       join support_conversations c on c.handle = m.handle and c.kind = $1
       group by m.handle
     ) t where t.last_sender = 'member'`,
    [kind],
  );
  return Number(rows[0]?.count ?? 0);
}

// The operator's private note on a thread, encrypted with the group's content key. A member's Data tab
// says whether one exists, never its text. An empty note is stored as none.
export async function getSupportNote(client: Queryable, handle: string, km: SupportKeyManager): Promise<string> {
  const { rows } = await client.query<{ note_enc: Buffer | null }>('select note_enc from support_notes where handle = $1', [handle]);
  const enc = rows[0]?.note_enc;
  if (!enc) return '';
  const dekRef = await getContentDekRefByHandle(client, handle);
  if (!dekRef) return '';
  return km.unwrapDek(dekRef, enc).catch(() => '[unavailable]');
}

export async function setSupportNote(client: Queryable, handle: string, note: string, km: SupportKeyManager): Promise<boolean> {
  const dekRef = await getContentDekRefByHandle(client, handle);
  if (!dekRef) return false;
  const enc = note ? await km.wrapDek(dekRef, note) : null;
  const updatedAtEnc = await km.wrapDek(dekRef, new Date().toISOString());
  try {
    await client.query(
      `insert into support_notes (handle, note_enc, updated_at_enc) values ($1, $2, $3)
       on conflict (handle) do update set note_enc = excluded.note_enc, updated_at_enc = excluded.updated_at_enc`,
      [handle, enc, updatedAtEnc],
    );
    return true;
  } catch (err) {
    if (typeof err === 'object' && err !== null && (err as { code?: string }).code === FOREIGN_KEY_VIOLATION) {
      return false;
    }
    throw err;
  }
}

// An operator's reply is encrypted with the group's content key and stored with the operator's
// account ID.
export async function insertAdminReply(
  client: Queryable,
  handle: string,
  body: string,
  admin: AdminSupportIdentity,
  km: SupportKeyManager,
): Promise<SupportMessage | null> {
  const dekRef = await getContentDekRefByHandle(client, handle);
  if (!dekRef) return null;
  const bodyEnc = await km.wrapDek(dekRef, body);
  try {
    const { rows } = await client.query<InsertedRow>(
      `insert into support_messages (handle, sender_role, body_enc, admin_id) values ($1, 'admin', $2, $3) returning id, created_at`,
      [handle, bodyEnc, admin.id],
    );
    const row = rows[0];
    if (!row) throw new Error('Failed to insert support message');
    return {
      id: row.id,
      senderRole: 'admin',
      body,
      createdAt: row.created_at.toISOString(),
      adminDisplayName: admin.displayName,
      adminAvatar: admin.avatar,
      adminEmblemColor: admin.emblemColor,
      editedAt: null,
    };
  } catch (err) {
    if (typeof err === 'object' && err !== null && (err as { code?: string }).code === FOREIGN_KEY_VIOLATION) {
      return null;
    }
    throw err;
  }
}

// Report threads: an operator's question about a reported post goes to every member who reported it,
// each in a thread about that report alone, apart from their own support thread. The operator reads
// the answers merged into one log that does not say which reporter wrote which.

interface ReportReporter {
  reportHandle: string;
  initiativeId: string;
  participantId: string | null;
  ownerRole: SupportOwnerRole;
}

async function reportersForGroup(client: Queryable, groupRef: string, km: AnswerKeyManager): Promise<ReportReporter[]> {
  const { rows } = await client.query<{
    handle: string;
    initiative_id: string;
    reporter_link: string;
    reporter_role: 'participant' | 'organizer';
    content_dek_ref: string;
  }>(
    `select r.handle, r.initiative_id, r.reporter_link, r.reporter_role, i.content_dek_ref
       from reports r join initiatives i on i.id = r.initiative_id
      where r.post_ref = $1 and r.reporter_link is not null
      order by r.created_at asc`,
    [groupRef],
  );
  const owners = rows.length
    ? await ownersOfLinks(
        client,
        await answerLinkKey(km, rows[0]!.content_dek_ref),
        rows[0]!.initiative_id,
        'report',
        rows.map((r) => ({ scope: groupRef, link: r.reporter_link })),
      )
    : new Map<string, string>();
  return rows.flatMap((r) => {
    const participantId = owners.get(`${groupRef}:${r.reporter_link}`) ?? null;
    return participantId ? [{ reportHandle: r.handle, initiativeId: r.initiative_id, participantId, ownerRole: r.reporter_role }] : [];
  });
}

async function findOrCreateReportConversation(
  client: Queryable,
  reporter: ReportReporter,
  km: Pick<SupportKeyManager, 'wrapDek' | 'deriveDekSubkey'>,
): Promise<string> {
  const find = async (): Promise<string | null> => {
    const { rows } = await client.query<{ handle: string }>(
      'select handle from support_conversations where report_handle = $1',
      [reporter.reportHandle],
    );
    return rows[0]?.handle ?? null;
  };
  const existing = await find();
  if (existing) return existing;
  const createdAtEnc = await km.wrapDek(
    await contentDekRefForInitiative(client, reporter.initiativeId),
    new Date().toISOString(),
  );
  try {
    const { rows } = await client.query<{ handle: string }>(
      `insert into support_conversations
         (initiative_id, author_link, owner_role, kind, report_handle, created_at_enc)
       values ($1, $2, $3, 'report', $4, $5) returning handle`,
      [
        reporter.initiativeId,
        await threadLink(client, km, reporter.participantId, `report:${reporter.reportHandle}`),
        reporter.ownerRole,
        reporter.reportHandle,
        createdAtEnc,
      ],
    );
    const handle = rows[0]?.handle;
    if (!handle) throw new Error('Failed to create report conversation');
    return handle;
  } catch (err) {
    if (typeof err === 'object' && err !== null && (err as { code?: string }).code === UNIQUE_VIOLATION) {
      const won = await find();
      if (won) return won;
    }
    throw err;
  }
}

// Sends one question to every reporter of a post who can still be reached, and returns only how many
// it reached.
export async function askReportersOfGroup(
  client: Queryable,
  groupRef: string,
  body: string,
  admin: AdminSupportIdentity,
  km: SupportKeyManager,
): Promise<{ delivered: number }> {
  const reporters = await reportersForGroup(client, groupRef, km);
  let delivered = 0;
  for (const reporter of reporters) {
    const handle = await findOrCreateReportConversation(client, reporter, km);
    const message = await insertAdminReply(client, handle, body, admin, km);
    if (message) delivered += 1;
  }
  return { delivered };
}

// Writes an operator's message into one member's own thread, making the thread if needed. A key that
// names no member gets nothing.
export async function notifyMember(
  client: Queryable,
  key: { initiativeId: string; ownerRole: SupportOwnerRole; participantId: string | null },
  body: string,
  admin: AdminSupportIdentity,
  km: SupportKeyManager,
): Promise<SupportMessage | null> {
  if (!key.participantId) return null;
  const handle = await findOrCreateConversation(client, { ...key, kind: 'member' }, km);
  return insertAdminReply(client, handle, body, admin, km);
}

// Tells the author of a withheld post, in a thread about that case alone, never in their own support
// thread. The thread belongs to the author as a person and stays with them if the organizer seat
// moves.
export async function notifyAuthorOfTakedown(
  client: Queryable,
  key: { initiativeId: string; participantId: string; ownerRole: SupportOwnerRole; groupRef: string },
  body: string,
  admin: AdminSupportIdentity,
  km: SupportKeyManager,
): Promise<SupportMessage | null> {
  const find = async (): Promise<string | null> => {
    const { rows } = await client.query<{ handle: string }>(
      "select handle from support_conversations where takedown_post_ref = $1 and kind = 'takedown'",
      [key.groupRef],
    );
    return rows[0]?.handle ?? null;
  };
  let handle = await find();
  if (!handle) {
    const createdAtEnc = await km.wrapDek(
      await contentDekRefForInitiative(client, key.initiativeId),
      new Date().toISOString(),
    );
    try {
      const { rows } = await client.query<{ handle: string }>(
        `insert into support_conversations
           (initiative_id, author_link, owner_role, kind, takedown_post_ref, created_at_enc)
         values ($1, $2, $3, 'takedown', $4, $5) returning handle`,
        [key.initiativeId, await threadLink(client, km, key.participantId, `takedown:${key.groupRef}`), key.ownerRole, key.groupRef, createdAtEnc],
      );
      handle = rows[0]?.handle ?? null;
    } catch (err) {
      if (typeof err === 'object' && err !== null && (err as { code?: string }).code === UNIQUE_VIOLATION) {
        handle = await find();
      } else {
        throw err;
      }
    }
  }
  if (!handle) return null;
  return insertAdminReply(client, handle, body, admin, km);
}

// The language for a notice written to a member: their notification language, which is set only if
// they turned notifications on.
export async function memberLocaleFor(client: Queryable, participantId: string | null): Promise<string | null> {
  if (!participantId) return null;
  const { rows } = await client.query<{ notify_lang: string | null }>(
    'select notify_lang from participants where id = $1',
    [participantId],
  );
  return rows[0]?.notify_lang ?? null;
}

export interface ReportFollowupActivity {
  replies: number;
  lastReplyAt: string | null;
  asked: boolean;
}

// For the report queue: how many replies the reporters have sent and when the last came, per reported
// post. No handle, member or group is returned.
export async function getReportFollowupActivity(
  db: Queryable,
  refs: string[],
): Promise<Map<string, ReportFollowupActivity>> {
  const out = new Map<string, ReportFollowupActivity>();
  if (refs.length === 0) return out;
  const { rows } = await db.query<{ ref: string; replies: string; last_reply_at: Date | null; total: string }>(
    `select r.post_ref as ref,
            count(*) filter (where m.sender_role = 'member') as replies,
            max(m.created_at) filter (where m.sender_role = 'member') as last_reply_at,
            count(*) as total
       from support_messages m
       join support_conversations c on c.handle = m.handle and c.kind = 'report'
       join reports r on r.handle = c.report_handle
      where r.post_ref = any($1::uuid[])
      group by r.post_ref`,
    [refs],
  );
  for (const row of rows) {
    out.set(row.ref, {
      replies: Number(row.replies),
      lastReplyAt: row.last_reply_at ? row.last_reply_at.toISOString() : null,
      asked: Number(row.total) > 0,
    });
  }
  return out;
}

// One page of all reporters' threads about one post, merged in time order and decrypted. A reporter's
// message says only that a member wrote it, never which one.
export async function getMergedReportLogForGroup(
  client: Queryable,
  groupRef: string,
  km: SupportKeyManager,
  opts?: { limit?: number; before?: CaseLogCursor | null },
): Promise<CaseLogPage> {
  return caseLogPage(client, km, 'report', groupRef, opts);
}

export interface TakedownActivity {
  replies: number;
  lastReplyAt: string | null;
  awaitingTeam: boolean;
}

// What the author of a withheld post has said back, per case, and which cases the author wrote in
// last. Only case references, counts and times are returned.
export async function getTakedownActivity(db: Queryable, refs: string[]): Promise<Map<string, TakedownActivity>> {
  const out = new Map<string, TakedownActivity>();
  if (refs.length === 0) return out;
  const { rows } = await db.query<{ ref: string; replies: string; last_reply_at: Date | null; last_sender: SupportSenderRole }>(
    `select c.takedown_post_ref as ref,
            count(*) filter (where m.sender_role = 'member') as replies,
            max(m.created_at) filter (where m.sender_role = 'member') as last_reply_at,
            (array_agg(m.sender_role order by m.created_at desc, m.id desc))[1] as last_sender
       from support_messages m
       join support_conversations c on c.handle = m.handle and c.kind = 'takedown'
      where c.takedown_post_ref = any($1::uuid[])
      group by c.takedown_post_ref`,
    [refs],
  );
  for (const row of rows) {
    out.set(row.ref, {
      replies: Number(row.replies),
      lastReplyAt: row.last_reply_at ? row.last_reply_at.toISOString() : null,
      awaitingTeam: row.last_sender === 'member',
    });
  }
  return out;
}

export async function refsAwaitingAuthorReply(db: Queryable): Promise<string[]> {
  const { rows } = await db.query<{ ref: string }>(
    `select c.takedown_post_ref as ref
       from support_conversations c
       join support_messages m on m.handle = c.handle
      where c.kind = 'takedown'
      group by c.takedown_post_ref
     having (array_agg(m.sender_role order by m.created_at desc, m.id desc))[1] = 'member'`,
  );
  return rows.map((r) => r.ref);
}

// The author's thread about one case, decrypted for the operator, kept apart from the reporters' log.
export async function getTakedownLogForGroup(
  client: Queryable,
  groupRef: string,
  km: SupportKeyManager,
  opts?: { limit?: number; before?: CaseLogCursor | null },
): Promise<CaseLogPage> {
  return caseLogPage(client, km, 'takedown', groupRef, opts);
}

export type CaseLogCursor = { at: string; id: string };

export type CaseLogPage = { messages: SupportMessage[]; earlier: string | null };

const CASE_LOG_CURSOR_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export function parseCaseLogCursor(value: string): CaseLogCursor | null {
  const m = CASE_LOG_CURSOR_RE.exec(value);
  return m ? { at: m[1]!, id: m[2]! } : null;
}

// One page of a case's log for the operator, decrypted: the newest messages, or those before a given one.
async function caseLogPage(
  client: Queryable,
  km: SupportKeyManager,
  kind: 'report' | 'takedown',
  groupRef: string,
  opts?: { limit?: number; before?: CaseLogCursor | null },
): Promise<CaseLogPage> {
  const limit = opts?.limit ?? DEFAULT_THREAD_LIMIT;
  const before = opts?.before ?? null;
  const scope = kind === 'report'
    ? { join: "join support_conversations c on c.handle = m.handle and c.kind = 'report' join reports r on r.handle = c.report_handle", where: 'r.post_ref = $1' }
    : { join: "join support_conversations c on c.handle = m.handle and c.kind = 'takedown'", where: 'c.takedown_post_ref = $1' };
  const { rows } = await client.query<MessageRowEnc & { initiative_id: string; at_us: string }>(
    `select m.id, m.sender_role, m.body_enc, m.created_at, m.edited_at, m.admin_id,
            a.support_display_name as admin_display_name,
            ${adminAvatarRefSql('a')} as admin_avatar,
            a.support_emblem_color as admin_emblem_color,
            c.initiative_id,
            to_char(m.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at_us
       from support_messages m
       ${scope.join}
       left join admin_accounts a on a.id = m.admin_id
      where ${scope.where}
        and ($3::timestamptz is null or (m.created_at, m.id) < ($3::timestamptz, $4::uuid))
      order by m.created_at desc, m.id desc
      limit $2`,
    [groupRef, limit + 1, before?.at ?? null, before?.id ?? null],
  );
  const page = rows.slice(0, limit);
  const oldest = page.at(-1);
  const earlier = rows.length > limit && oldest ? `${oldest.at_us}|${oldest.id}` : null;
  if (page.length === 0) return { messages: [], earlier: null };
  const dekRef = await contentDekRefForInitiative(client, page[0]!.initiative_id);
  const messages = await Promise.all(
    [...page].reverse().map(async (row) => ({
      id: row.id,
      senderRole: row.sender_role,
      body: await km.unwrapDek(dekRef, row.body_enc).catch(() => '[unavailable]'),
      createdAt: row.created_at.toISOString(),
      adminDisplayName: row.admin_display_name,
      adminAvatar: row.admin_avatar,
      adminEmblemColor: row.admin_emblem_color,
      editedAt: row.edited_at ? row.edited_at.toISOString() : null,
    })),
  );
  return { messages, earlier };
}

// Answers the author in their case thread. It never makes one, since only the withhold notice does.
export async function replyToAuthorOfTakedown(
  client: Queryable,
  groupRef: string,
  body: string,
  admin: AdminSupportIdentity,
  km: SupportKeyManager,
): Promise<SupportMessage | null> {
  const { rows } = await client.query<{ handle: string }>(
    "select handle from support_conversations where takedown_post_ref = $1 and kind = 'takedown'",
    [groupRef],
  );
  const handle = rows[0]?.handle;
  if (!handle) return null;
  return insertAdminReply(client, handle, body, admin, km);
}

export interface MemberReportThread {
  handle: string;
  kind: 'report' | 'takedown';
  reason: ReportReason | null;
  reportedAt: string;
  messageCount: number;
  lastAt: string;
  awaitingYou: boolean;
  unread: number;
  readAt: string | null;
}

// A member's own report and takedown threads, at most 50, found by the member who owns them and never
// by the organizer seat. Each shows the reason they gave, counts, times and unread replies.
export const MAX_MEMBER_REPORT_THREADS = 50;

export async function listReportThreadsForMember(
  client: Queryable,
  key: ConversationKey,
  km: AnswerKeyManager,
): Promise<{ threads: MemberReportThread[]; hasMore: boolean }> {
  const viewer = key.viewerParticipantId ?? key.participantId ?? null;
  const owned = {
    clause: 'c.author_link = any($1::text[])',
    links: await caseThreadLinks(client, km, viewer),
  };
  const { rows } = await client.query<{
    handle: string;
    kind: 'report' | 'takedown';
    reason: ReportReason | null;
    reported_at: Date;
    message_count: string;
    last_at: Date;
    last_sender: SupportSenderRole;
    member_read_at: Date | null;
    unread: string;
  }>(
    `select c.handle,
            c.kind,
            r.reason,
            coalesce(r.created_at, min(m.created_at)) as reported_at,
            count(m.id)::int as message_count,
            max(m.created_at) as last_at,
            (array_agg(m.sender_role order by m.created_at desc, m.id desc))[1] as last_sender,
            c.member_read_at,
            count(*) filter (
              where m.sender_role = 'admin'
                and m.created_at >= coalesce(c.member_read_at, to_timestamp(0)) + interval '1 millisecond'
            )::int as unread
       from support_conversations c
       left join reports r on r.handle = c.report_handle
       join support_messages m on m.handle = c.handle
      where c.kind in ('report', 'takedown') and ${owned.clause}
      group by c.handle, c.kind, r.reason, r.created_at, c.member_read_at
      order by max(m.created_at) desc
      limit $2`,
    [owned.links, MAX_MEMBER_REPORT_THREADS + 1],
  );
  const hasMore = rows.length > MAX_MEMBER_REPORT_THREADS;
  const page = hasMore ? rows.slice(0, MAX_MEMBER_REPORT_THREADS) : rows;
  const threads = page.map((r) => ({
    handle: r.handle,
    kind: r.kind,
    reason: r.reason,
    reportedAt: r.reported_at.toISOString(),
    messageCount: Number(r.message_count),
    lastAt: r.last_at.toISOString(),
    awaitingYou: r.last_sender === 'admin',
    unread: Number(r.unread),
    readAt: r.member_read_at ? r.member_read_at.toISOString() : null,
  }));
  return { threads, hasMore };
}

// Moves a member's read point in one of their threads forward, never back. The operator console's
// database role cannot read it.
export async function advanceReportThreadRead(
  client: Queryable,
  handle: string,
  key: ConversationKey,
  at: string,
  km: AnswerKeyManager,
): Promise<string | null> {
  const { rows } = await client.query<{ member_read_at: Date | null }>(
    `update support_conversations
        set member_read_at = greatest(member_read_at, $2::timestamptz)
      where handle = $1 and kind in ('report', 'takedown')
        and author_link = $3
      returning member_read_at`,
    [handle, at, await linkForHandle(client, km, handle, key.viewerParticipantId ?? key.participantId ?? null)],
  );
  return rows[0]?.member_read_at ? rows[0].member_read_at.toISOString() : null;
}

// How far a member has read in their conversation with labor organizers: one time on that
// conversation, for them alone. It only moves forward, and the console's database role cannot read it.
export async function professionalReadAt(client: Queryable, km: AnswerKeyManager, participantId: string | null): Promise<string | null> {
  const link = await threadLink(client, km, participantId, 'professional');
  if (!link) return null;
  const { rows } = await client.query<{ member_read_at: Date | null }>(
    "select member_read_at from support_conversations where kind = 'professional' and author_link = $1",
    [link],
  );
  return rows[0]?.member_read_at?.toISOString() ?? null;
}

export async function advanceProfessionalRead(client: Queryable, km: AnswerKeyManager, participantId: string, at: string): Promise<void> {
  const link = await threadLink(client, km, participantId, 'professional');
  if (!link) return;
  await client.query(
    `update support_conversations set member_read_at = greatest(member_read_at, $2::timestamptz)
      where kind = 'professional' and author_link = $1`,
    [link, at],
  );
}

// Checks that a thread handle sent by the browser is one of the caller's own report or takedown threads.
export async function reportThreadBelongsTo(
  client: Queryable,
  handle: string,
  key: ConversationKey,
  km: AnswerKeyManager,
): Promise<boolean> {
  const { rows } = await client.query(
    `select 1 from support_conversations
      where handle = $1 and kind in ('report', 'takedown')
        and author_link = $2`,
    [handle, await linkForHandle(client, km, handle, key.viewerParticipantId ?? key.participantId ?? null)],
  );
  return rows.length > 0;
}

// A member's reply in one of their case threads, encrypted with the group's content key.
export async function sendReportThreadMessage(
  client: Queryable,
  handle: string,
  body: string,
  km: SupportKeyManager,
): Promise<SupportMessage | null> {
  const dekRef = await getContentDekRefByHandle(client, handle);
  if (!dekRef) return null;
  const bodyEnc = await km.wrapDek(dekRef, body);
  const { rows } = await client.query<InsertedRow>(
    `insert into support_messages (handle, sender_role, body_enc) values ($1, 'member', $2) returning id, created_at`,
    [handle, bodyEnc],
  );
  const row = rows[0];
  if (!row) throw new Error('Failed to insert report thread message');
  return {
    id: row.id,
    senderRole: 'member',
    body,
    createdAt: row.created_at.toISOString(),
    adminDisplayName: null,
    adminAvatar: null,
    adminEmblemColor: null,
    editedAt: null,
  };
}

// One of a member's case threads, decrypted, once the caller has checked it is theirs.
export async function getReportThreadForMember(
  client: Queryable,
  handle: string,
  km: SupportKeyManager,
  opts?: { limit?: number; before?: ThreadCursor; after?: ThreadCursor },
): Promise<SupportMessage[]> {
  const [enc, dekRef] = await Promise.all([
    queryThreadPageEnc(client, handle, opts),
    getContentDekRefByHandle(client, handle),
  ]);
  if (!dekRef) return [];
  return Promise.all(
    enc.map(async (m) => ({
      id: m.id,
      senderRole: m.senderRole,
      body: await km.unwrapDek(dekRef, m.bodyEnc).catch(() => '[unavailable]'),
      createdAt: m.createdAt,
      adminDisplayName: m.adminDisplayName,
      adminAvatar: m.adminAvatar,
      adminEmblemColor: m.adminEmblemColor,
      editedAt: m.editedAt,
    })),
  );
}
