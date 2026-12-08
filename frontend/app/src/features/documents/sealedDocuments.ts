// Seals and opens documents in the browser. A title and body are sealed with the key of the document's
// channel, the group key or the Verified chat's, and a suggestion is sealed to the team key and to its
// writer's own key.
import { ApiError, type Fetcher } from '../../api/client';
import { listDocuments } from '../../api/documents';
import type { SearchMatch, SearchPage } from '../../api/search';
import { matchesNeedle, snippetAround } from '../../lib/searchMatch';
import type { Document, DocumentSuggestion, DocumentSummary } from '../../api/types';
import { b64urlEncode, randomBytes } from '../../crypto/bytes';
import { heldSession } from '../../crypto/groupKeyStore';
import { heldPrivateKey, heldPublicKey } from '../../crypto/memberKeys';
import { HISTORY_FIELD, openText, SEALED_TEXT, sealText, type TextPurpose } from '../../crypto/postText';
import { heldRoomKeys, loadRoomKeys } from '../../crypto/roomKeyStore';
import { heldTeamKeys, loadTeamKeys, sealingEpoch, type OwnKeys } from '../../crypto/teamKeyStore';
import { openSuggestionEnvelope, sealSuggestionEnvelope, teamMessageEpoch } from '../../crypto/teamKeys';
import { heldVerifiedKeys } from '../../crypto/verifiedKeyStore';
import i18n from '../../i18n/config';
import { refuseTooLong, SEALING_AUTHOR_UNKNOWN, SEALING_LOCKED, withOwnKey } from '../feed/sealedComposer';
import { withoutOurFlags } from '../e2ee/ourFlags';

export type DocumentChannel = 'all' | 'verified';
export type DocumentOpened = 'open' | 'locked' | 'unreadable';
export const DOCUMENT_LIMITS = { title: 200, body: 100_000, note: 2000 } as const;

export const documentChannel = (doc: Pick<DocumentSummary, 'verifiedOnly'>): DocumentChannel => (doc.verifiedOnly ? 'verified' : 'all');

function keysFor(initiativeId: string, channel: DocumentChannel): ReadonlyMap<number, CryptoKey> | null {
  const held = heldSession();
  if (!held || held.initiativeId !== initiativeId) return null;
  const keys = channel === 'all' ? held.keys : heldVerifiedKeys(initiativeId, held.subjectId);
  return keys && keys.size > 0 ? keys : null;
}

const placeholder = (state: Exclude<DocumentOpened, 'open'>) => i18n.t(state === 'locked' ? 'inviteWords.lockedMessage' : 'feed.sealedUnreadable');

type Opened = { opened?: DocumentOpened; documentNonce?: string; historySealed?: true };

async function open(initiativeId: string, channel: DocumentChannel, purpose: TextPurpose, sealed: string, parent: string | null, author = '', history?: string, expectedTag?: string) {
  const keys = keysFor(initiativeId, channel);
  if (!keys) return { ok: false as const, reason: 'locked' as const };
  return openText(keys, { initiativeId, purpose, channel, binding: { author, parent, place: '', ...(history !== undefined ? { history } : {}) } }, sealed, expectedTag);
}

async function openAsWrittenOrHistory(initiativeId: string, channel: DocumentChannel, purpose: TextPurpose, sealed: string, parent: string | null) {
  const asWritten = await open(initiativeId, channel, purpose, sealed, parent);
  if (asWritten.ok || asWritten.reason === 'locked') return { ...asWritten, history: false };
  const asHistory = await open(initiativeId, channel, purpose, sealed, parent, '', HISTORY_FIELD.history);
  return asHistory.ok ? { ...asHistory, history: true } : { ...asWritten, history: false };
}

function ownKeys(initiativeId: string): OwnKeys | null {
  const held = heldSession();
  if (!held || held.initiativeId !== initiativeId) return null;
  const privateKey = heldPrivateKey(initiativeId, held.subjectId);
  const publicKey = heldPublicKey(initiativeId, held.subjectId);
  return privateKey && publicKey ? { initiativeId, subjectId: held.subjectId, privateKey, publicKey } : null;
}

// Reads the team keys a suggestion is sealed to when this app holds none, when its room keys have changed,
// or when its last read is a minute old.
export const TEAM_KEYS_FRESH_MS = 60_000;
let lastTeamRead: { who: string; at: number; room: string } | null = null;
let lastRoomRead: { who: string; at: number } | null = null;
export async function ensureTeamKeys(fetcher: Fetcher, initiativeId: string, opts: { force?: boolean; roomKeys?: boolean } = {}): Promise<void> {
  const own = ownKeys(initiativeId);
  if (!own) return;
  const who = `${initiativeId}|${own.subjectId}`;
  const roomTried = lastRoomRead !== null && lastRoomRead.who === who && Date.now() - lastRoomRead.at < TEAM_KEYS_FRESH_MS;
  if (opts.roomKeys && !roomTried && !heldRoomKeys(initiativeId, own.subjectId)?.size && heldSession()?.keys.size) {
    lastRoomRead = { who, at: Date.now() };
    await loadRoomKeys(fetcher, own).catch(() => undefined);
  }
  const room = [...(heldRoomKeys(initiativeId, own.subjectId)?.keys() ?? [])].sort((a, b) => a - b).join(',');
  const fresh = lastTeamRead !== null && lastTeamRead.who === who && lastTeamRead.room === room && Date.now() - lastTeamRead.at < TEAM_KEYS_FRESH_MS;
  if (heldTeamKeys(initiativeId, own.subjectId) && fresh && !opts.force) return;
  lastTeamRead = { who, at: Date.now(), room };
  await loadTeamKeys(fetcher, own).catch(() => undefined);
}

function envelopeParts(content: string): [string, string, string | null] | null {
  let parts: unknown;
  try {
    parts = JSON.parse(content);
  } catch {
    return null;
  }
  if (!Array.isArray(parts) || parts.length !== 3) return null;
  const [proposed, base, note] = parts as unknown[];
  if (typeof proposed !== 'string' || typeof base !== 'string' || (note !== null && typeof note !== 'string')) return null;
  if (![proposed, base, ...(note === null ? [] : [note])].every((t) => SEALED_TEXT.test(t))) return null;
  return [proposed, base, note as string | null];
}

const OUR_FLAGS = ['historySealed', 'opened', 'documentNonce'] as const;

// Opens a document's title, then its body under the random identifier sealed inside the title, so a body
// moved under another title opens for no one. Marks only this app may set are dropped from what the server
// sends.
export async function openDocument<T extends DocumentSummary & { body?: string }>(initiativeId: string, wire: T): Promise<T & Opened> {
  const doc = withoutOurFlags(wire, OUR_FLAGS);
  if (!doc.textSealed) return doc;
  const channel = documentChannel(doc);
  const title = await openAsWrittenOrHistory(initiativeId, channel, 'document-title', doc.title, null);
  if (!title.ok) return { ...doc, title: placeholder(title.reason), ...(doc.body !== undefined ? { body: '' } : {}), opened: title.reason };
  const history = title.history ? { historySealed: true as const } : {};
  if (doc.body === undefined) return { ...doc, title: title.text, opened: 'open', documentNonce: title.parent, ...history };
  const body = await openAsWrittenOrHistory(initiativeId, channel, 'document-body', doc.body, title.parent);
  if (!body.ok) return { ...doc, title: title.text, body: '', opened: body.reason, documentNonce: title.parent, ...history };
  return { ...doc, title: title.text, body: body.text, opened: 'open', documentNonce: title.parent, ...(title.history || body.history ? { historySealed: true as const } : {}) };
}

export async function listOpenedDocuments(fetcher: Fetcher, initiativeId: string) {
  return Promise.all((await listDocuments(fetcher, initiativeId)).map((d) => openDocument(initiativeId, d)));
}

// Waits up to 20 seconds for the group key, for a document made just after its group.
export async function untilGroupKeyHeld(initiativeId: string, timeoutMs = 20_000, everyMs = 500): Promise<boolean> {
  for (let waited = 0; waited <= timeoutMs; waited += everyMs) {
    if (keysFor(initiativeId, 'all')) return true;
    await new Promise((r) => setTimeout(r, everyMs));
  }
  return false;
}

// Search over sealed documents is matched on this device: the server returns them as stored and does not
// learn which matched. One that does not open is counted apart, never called searched.
export async function withSealedDocumentMatches(initiativeId: string, page: SearchPage, query: string): Promise<SearchPage> {
  const sealed = (page.sealed ?? []).filter((e) => e.titleSealed !== undefined);
  if (sealed.length === 0) return page;
  const found: SearchMatch[] = [];
  let unopened = 0;
  for (const entry of sealed) {
    const doc = await openDocument(initiativeId, {
      id: entry.id, title: entry.titleSealed!, body: entry.contentSealed, textSealed: true, verifiedOnly: entry.verifiedOnly === true,
      version: 0, createdAt: entry.createdAt, updatedAt: entry.createdAt,
    });
    if (doc.opened !== 'open') {
      unopened += 1;
      continue;
    }
    if (matchesNeedle(doc.title, query)) found.push({ id: entry.id, createdAt: entry.createdAt, field: 'title', snippet: snippetAround(doc.title, query) });
    else if (matchesNeedle(doc.body, query)) found.push({ id: entry.id, createdAt: entry.createdAt, field: 'body', snippet: snippetAround(doc.body, query) });
  }
  const matches = [...page.matches, ...found].sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));
  return { ...page, matches, unopened: (page.unopened ?? 0) + unopened };
}

// A suggestion opens from one envelope, with the team's key or the writer's own, under the handle and key
// the server lists for its writer. Its proposal, base and note then open only for this document's
// identifier.
export async function openSuggestion(
  initiativeId: string,
  doc: Document & Opened,
  wire: DocumentSuggestion,
): Promise<DocumentSuggestion & { opened?: DocumentOpened; historySealed?: true }> {
  const s = withoutOurFlags(wire, OUR_FLAGS);
  const unread = (opened: Exclude<DocumentOpened, 'open'>) => ({ ...s, proposedBody: '', baseBody: null, note: null, opened });
  if (!s.textSealed) return s;
  if (doc.opened !== 'open' || doc.documentNonce === undefined) return unread(doc.opened === 'locked' ? 'locked' : 'unreadable');
  const epoch = teamMessageEpoch(s.proposedBody);
  if (epoch === null || !s.suggesterHandle || !s.authorKey) return unread('unreadable');
  const own = ownKeys(initiativeId);
  if (!own) return unread('locked');
  const writer = `@${s.suggesterHandle}~${s.authorKey}`;
  const binding = { initiativeId, documentNonce: doc.documentNonce, writer };
  const team = heldTeamKeys(initiativeId, own.subjectId);
  const teamPrivate = team?.privates.get(epoch)?.ecdhPrivate ?? null;
  let content: string | null = null;
  if (teamPrivate) content = await openSuggestionEnvelope(s.proposedBody, binding, teamPrivate, 'team').catch(() => null);
  if (content === null) content = await openSuggestionEnvelope(s.proposedBody, binding, own.privateKey, 'member').catch(() => null);
  if (content === null) return unread(teamPrivate || (team && !team.state.lead) ? 'unreadable' : 'locked');
  const parts = envelopeParts(content);
  if (!parts) return unread('unreadable');
  const channel = documentChannel(doc);
  const tags = s.frankingTags;
  const history = tags ? new Date(s.createdAt).toISOString() : undefined;
  if (tags && (parts[2] !== null) !== (tags.note !== undefined)) return unread('unreadable');
  const [proposed, base, note] = await Promise.all([
    open(initiativeId, channel, 'document-suggestion', parts[0], doc.documentNonce, writer, history, tags?.proposal),
    open(initiativeId, channel, 'document-base', parts[1], doc.documentNonce, writer, history, tags ? (tags.base ?? '') : undefined),
    parts[2] === null ? null : open(initiativeId, channel, 'document-note', parts[2], doc.documentNonce, writer, history, tags?.note),
  ]);
  if (!proposed.ok) return unread(proposed.reason);
  if (!base.ok || (note && !note.ok)) return unread('unreadable');
  return { ...s, proposedBody: proposed.text, baseBody: base.text, note: note?.ok ? note.text : null, opened: 'open', ...(tags ? { historySealed: true as const } : {}) };
}

async function seal(initiativeId: string, channel: DocumentChannel, purpose: TextPurpose, text: string, parent: string, author = ''): Promise<string> {
  const keys = keysFor(initiativeId, channel);
  if (!keys) throw new ApiError(409, SEALING_LOCKED);
  return sealText(keys, { initiativeId, purpose, channel, binding: { author, parent, place: '' } }, text);
}

// A new document's title and body are sealed under a fresh random identifier, in the channel it is made
// in.
export async function newDocumentText(
  initiativeId: string,
  channel: DocumentChannel,
  texts: { title: string; body: string },
): Promise<{ titleSealed: string; bodySealed: string }> {
  refuseTooLong(texts.title, DOCUMENT_LIMITS.title);
  refuseTooLong(texts.body, DOCUMENT_LIMITS.body);
  const nonce = b64urlEncode(randomBytes(16));
  return {
    titleSealed: await seal(initiativeId, channel, 'document-title', texts.title, nonce),
    bodySealed: await seal(initiativeId, channel, 'document-body', texts.body, nonce),
  };
}

type Target = Pick<DocumentSummary, 'verifiedOnly' | 'textSealed'> & Opened & { title?: string; body?: string };

// Nothing plain is written over a document whose stored text is sealed, and nothing at all over a sealed
// document this app could not open.
function refusePlainOverSealed(doc: Target): void {
  if ([doc.title, doc.body].some((t) => typeof t === 'string' && SEALED_TEXT.test(t))) throw new ApiError(409, SEALING_LOCKED);
}

function nonceOf(doc: Target): string {
  if (doc.opened !== 'open' || doc.documentNonce === undefined) throw new ApiError(409, SEALING_LOCKED);
  return doc.documentNonce;
}

// An edit is sent sealed: a sealed document's under its identifier, and a plain document's with its title
// under a fresh identifier. Without a title to seal it under, the edit is refused.
export async function editDocumentText(
  initiativeId: string,
  doc: Target,
  texts: { body: string; title?: string },
): Promise<{ bodySealed: string; titleSealed?: string }> {
  if (!doc.textSealed) {
    refusePlainOverSealed(doc);
    const title = texts.title ?? doc.title;
    if (title === undefined) throw new ApiError(409, SEALING_LOCKED);
    return newDocumentText(initiativeId, documentChannel(doc), { title, body: texts.body });
  }
  const nonce = nonceOf(doc);
  const channel = documentChannel(doc);
  refuseTooLong(texts.body, DOCUMENT_LIMITS.body);
  if (texts.title !== undefined) refuseTooLong(texts.title, DOCUMENT_LIMITS.title);
  return {
    bodySealed: await seal(initiativeId, channel, 'document-body', texts.body, nonce),
    ...(texts.title !== undefined ? { titleSealed: await seal(initiativeId, channel, 'document-title', texts.title, nonce) } : {}),
  };
}

// Each of a suggestion's texts is sealed under the document's identifier and this app's own handle and
// key, then all three in one envelope to the newest team key and the writer's own key. On a plain document
// it is refused.
export async function suggestionText(
  initiativeId: string,
  doc: Target,
  texts: { proposedBody: string; note?: string; baseBody: string; baseVersion: number },
  writer: { handle: string | null; fetcher: Fetcher },
): Promise<{ suggestionSealed: string; authorKey: string; baseVersion: number }> {
  if (!doc.textSealed) {
    refusePlainOverSealed(doc);
    throw new ApiError(409, SEALING_LOCKED);
  }
  const nonce = nonceOf(doc);
  const channel = documentChannel(doc);
  refuseTooLong(texts.proposedBody, DOCUMENT_LIMITS.body);
  if (texts.note !== undefined) refuseTooLong(texts.note, DOCUMENT_LIMITS.note);
  if (!writer.handle) throw new ApiError(409, SEALING_AUTHOR_UNKNOWN);
  const author = await withOwnKey(`@${writer.handle}`);
  const own = ownKeys(initiativeId);
  if (!own) throw new ApiError(409, SEALING_LOCKED);
  await ensureTeamKeys(writer.fetcher, initiativeId);
  const team = sealingEpoch(initiativeId, own.subjectId);
  if (!team) throw new ApiError(409, SEALING_LOCKED);
  const parts = [
    await seal(initiativeId, channel, 'document-suggestion', texts.proposedBody, nonce, author),
    await seal(initiativeId, channel, 'document-base', texts.baseBody, nonce, author),
    texts.note !== undefined ? await seal(initiativeId, channel, 'document-note', texts.note, nonce, author) : null,
  ];
  return {
    suggestionSealed: await sealSuggestionEnvelope(JSON.stringify(parts), { initiativeId, documentNonce: nonce, writer: author }, team, own.publicKey),
    authorKey: author.slice(author.indexOf('~') + 1),
    baseVersion: texts.baseVersion,
  };
}

// When the server says a newer team key exists, the newest is read and the suggestion sealed again, once.
export async function sendSuggestion<T>(
  initiativeId: string,
  doc: Target,
  texts: { proposedBody: string; note?: string; baseBody: string; baseVersion: number },
  writer: { handle: string | null; fetcher: Fetcher },
  send: (body: Awaited<ReturnType<typeof suggestionText>>) => Promise<T>,
): Promise<T> {
  try {
    return await send(await suggestionText(initiativeId, doc, texts, writer));
  } catch (err) {
    if (!(err instanceof ApiError && err.code === 'team_key_not_newest')) throw err;
    await ensureTeamKeys(writer.fetcher, initiativeId, { force: true });
    return send(await suggestionText(initiativeId, doc, texts, writer));
  }
}

// An accepted suggestion's merged body is sealed as the document's body. On a plain document it is sealed
// with the title under a fresh identifier, and refused when no title was served.
export async function mergedBodyText(
  initiativeId: string,
  doc: Target,
  mergedBody: string,
): Promise<{ mergedBody: string } | { mergedBodySealed: string; titleSealed?: string }> {
  if (!doc.textSealed) {
    refusePlainOverSealed(doc);
    if (doc.title === undefined) throw new ApiError(409, SEALING_LOCKED);
    const sealed = await newDocumentText(initiativeId, documentChannel(doc), { title: doc.title, body: mergedBody });
    return { mergedBodySealed: sealed.bodySealed, titleSealed: sealed.titleSealed };
  }
  refuseTooLong(mergedBody, DOCUMENT_LIMITS.body);
  return { mergedBodySealed: await seal(initiativeId, documentChannel(doc), 'document-body', mergedBody, nonceOf(doc)) };
}
