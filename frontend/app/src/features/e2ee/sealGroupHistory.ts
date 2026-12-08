// Re-seals a group's plain history in an organizer's or co-organizer's browser. Each item written before
// sealed messages began is sealed as the app seals a new one, bound as history so it opens only as
// history.
import { ApiError, type Fetcher } from '../../api/client';
import {
  getHistoryCount,
  getHistoryDocuments,
  getHistoryFields,
  getHistorySuggestions,
  getHistoryTeam,
  getHistoryPage,
  markHistoryDone,
  sealHistory,
  sealHistoryAnnouncement,
  sealHistoryDocument,
  sealHistoryFields,
  sealHistorySuggestion,
  sealHistoryTeam,
  type HistoryAnnouncement,
  type HistoryDocument,
  type HistoryDocumentSuggestion,
  type HistoryField,
  type HistorySuggestion,
  type HistoryTeamMessage,
  type SealedSuggestionItem,
  type SealedTeamItem,
  type HistoryItem,
  type SealedHistoryItem,
} from '../../api/history';
import { b64urlEncode, randomBytes } from '../../crypto/bytes';
import { V313_SEALED_SINCE } from '../../config/features';
import { heldGroupBegan, heldSession } from '../../crypto/groupKeyStore';
import { HISTORY_FIELD, NO_BINDING, openText, sealText, sealTextDisclosingKey, type TextChannel, type TextPurpose } from '../../crypto/postText';
import { sealSuggestionEnvelope, sealTeamTextAsHistory } from '../../crypto/teamKeys';
import { sealingEpoch } from '../../crypto/teamKeyStore';
import { historyDoneHere, namedKeyStatus, rememberHistoryDone } from '../../crypto/knownKeys';
import { keyFingerprint, meetingPlaceBinding } from '../../crypto/postBinding';
import { heldRoomKeys } from '../../crypto/roomKeyStore';
import { heldVerifiedKeys } from '../../crypto/verifiedKeyStore';

function keysFor(initiativeId: string, channel: TextChannel): ReadonlyMap<number, CryptoKey> | null {
  const held = heldSession();
  if (!held || held.initiativeId !== initiativeId) return null;
  const keys = channel === 'all'
    ? held.keys
    : channel === 'leads' ? heldRoomKeys(initiativeId, held.subjectId) : heldVerifiedKeys(initiativeId, held.subjectId);
  return keys && keys.size > 0 ? keys : null;
}

// Only in a group whose own key says it began before sealed messages, and only items dated before sealing
// began.
export function historyMayBeSealed(initiativeId: string): boolean {
  return V313_SEALED_SINCE !== null && heldGroupBegan(initiativeId) === 'before-sealing';
}

export const writtenBefore = (createdAt: string | undefined): boolean =>
  V313_SEALED_SINCE !== null && typeof createdAt === 'string' && Date.parse(createdAt) < Date.parse(V313_SEALED_SINCE);

// A post or poll: sealed with its channel's key under its author and thread, with its franking key
// disclosed so the server can check the words it holds.
export async function sealHistoryItem(initiativeId: string, item: HistoryItem): Promise<SealedHistoryItem | null> {
  if (!historyMayBeSealed(initiativeId) || !writtenBefore(item.createdAt)) return null;
  const channel = item.audience;
  const keys = keysFor(initiativeId, channel);
  if (!keys) return null;
  const author = item.authorType === 'organizer' ? 'organizer' : `@${item.authorHandle ?? ''}~${item.authorKey ?? ''}`;
  const history = new Date(item.createdAt).toISOString();
  if (item.kind === 'poll' || item.kind === 'closed-poll') {
    const poll = b64urlEncode(randomBytes(16));
    const binding = { author, parent: poll, place: '', history };
    const question = await sealTextDisclosingKey(keys, { initiativeId, purpose: 'poll-question', channel, binding }, item.question ?? '');
    const options = await Promise.all(
      (item.options ?? []).map((o, i) => sealTextDisclosingKey(keys, { initiativeId, purpose: 'poll-option', channel, binding: { ...binding, place: String(i) } }, o)),
    );
    return { id: item.id, digest: item.digest, question, options };
  }
  const content = await sealTextDisclosingKey(keys, { initiativeId, purpose: 'post', channel, binding: { author, parent: item.parentId ?? '', place: '', history } }, item.content ?? '');
  if (item.kind === 'room-meeting') {
    if (!item.at) return null;
    const where = await sealText(keys, { initiativeId, purpose: 'meeting-details', channel, binding: { ...NO_BINDING, place: meetingPlaceBinding(item.at), history } }, item.where ?? '');
    return { id: item.id, digest: item.digest, content, where };
  }
  return { id: item.id, digest: item.digest, content };
}

// Each field kind's purpose and channels are fixed here, not taken from the server's listing.
export const HISTORY_FIELD_KINDS: Record<string, { purpose: TextPurpose; channels: ReadonlyArray<'all' | 'leads' | 'verified'> }> = {
  description: { purpose: 'initiative-description', channels: ['all'] },
  'strike-details': { purpose: 'strike-details', channels: ['all'] },
  'meeting-details': { purpose: 'meeting-details', channels: ['all'] },
  'area-name': { purpose: 'area-name', channels: ['all'] },
  'test-action': { purpose: 'test-action', channels: ['all'] },
  'shift-note': { purpose: 'shift-note', channels: ['all', 'verified'] },
  'record-shift-note': { purpose: 'shift-note', channels: ['all', 'verified'] },
  'verified-strike-details': { purpose: 'strike-details', channels: ['verified'] },
  'verified-meeting-details': { purpose: 'meeting-details', channels: ['verified'] },
  'verified-test-action': { purpose: 'test-action', channels: ['verified'] },
  'bookmark-name': { purpose: 'bookmark-name', channels: ['all', 'leads', 'verified'] },
};

// A field of the group is sealed only until this app has seen the history marked sealed.
export async function sealHistoryField(initiativeId: string, f: HistoryField): Promise<{ kind: string; id: string; digest: string; sealed: string } | null> {
  if (!historyMayBeSealed(initiativeId)) return null;
  const session = heldSession();
  if (!session || session.initiativeId !== initiativeId || historyDoneHere(initiativeId, session.subjectId) !== false) return null;
  const kind = Object.prototype.hasOwnProperty.call(HISTORY_FIELD_KINDS, f.kind) ? HISTORY_FIELD_KINDS[f.kind]! : null;
  if (!kind || !kind.channels.includes(f.channel)) return null;
  const keys = keysFor(initiativeId, f.channel);
  if (!keys) return null;
  const place = f.kind === 'bookmark-name' ? f.id : '';
  return { kind: f.kind, id: f.id, digest: f.digest, sealed: await sealText(keys, { initiativeId, purpose: kind.purpose, channel: f.channel, binding: { ...HISTORY_FIELD, place } }, f.text) };
}

async function suggestionMayFollow(initiativeId: string, subjectId: string, s: Pick<HistoryDocumentSuggestion, 'writerHandle' | 'writerPublicKey' | 'createdAt'>): Promise<boolean> {
  if (!writtenBefore(s.createdAt) || !sealingEpoch(initiativeId, subjectId)) return false;
  return namedKeyStatus(initiativeId, subjectId, s.writerHandle, await keyFingerprint(s.writerPublicKey)) === 'known';
}

// A document is sealed only when every plain suggestion on it can be sealed after it.
export async function sealDocumentAsHistory(
  initiativeId: string,
  d: HistoryDocument,
): Promise<{ id: string; digest: string; titleSealed: string; bodySealed: string; before: string; suggestions: string[] } | null> {
  if (!historyMayBeSealed(initiativeId) || !writtenBefore(d.createdAt)) return null;
  const keys = keysFor(initiativeId, d.channel);
  const held = heldSession();
  if (!keys || !held || held.initiativeId !== initiativeId) return null;
  for (const s of d.suggestions) if (!(await suggestionMayFollow(initiativeId, held.subjectId, s))) return null;
  const nonce = b64urlEncode(randomBytes(16));
  const binding = { ...HISTORY_FIELD, parent: nonce };
  return {
    id: d.id,
    digest: d.digest,
    titleSealed: await sealText(keys, { initiativeId, purpose: 'document-title', channel: d.channel, binding }, d.title),
    bodySealed: await sealText(keys, { initiativeId, purpose: 'document-body', channel: d.channel, binding }, d.body),
    before: V313_SEALED_SINCE!,
    suggestions: d.suggestions.map((s) => s.id),
  };
}

export async function sealAnnouncementAsHistory(
  initiativeId: string,
  a: HistoryAnnouncement,
): Promise<{ id: string; digest: string; titleSealed: string; before: string } | null> {
  if (!historyMayBeSealed(initiativeId) || !writtenBefore(a.createdAt)) return null;
  const keys = keysFor(initiativeId, a.channel);
  if (!keys) return null;
  const binding = { ...HISTORY_FIELD, parent: b64urlEncode(randomBytes(16)) };
  return {
    id: a.id,
    digest: a.digest,
    titleSealed: await sealText(keys, { initiativeId, purpose: 'document-title', channel: a.channel, binding }, a.title),
    before: V313_SEALED_SINCE!,
  };
}

// A message in a conversation with the team: sealed in the team envelope to the newest team key this app
// took and to the member's key, only when that key is one this app's memory knows.
export async function sealTeamMessageAsHistory(initiativeId: string, item: HistoryTeamMessage): Promise<SealedTeamItem | null> {
  if (!historyMayBeSealed(initiativeId) || !writtenBefore(item.createdAt) || !item.memberPublicKey) return null;
  const held = heldSession();
  if (!held || held.initiativeId !== initiativeId || held.keys.size === 0) return null;
  const team = sealingEpoch(initiativeId, held.subjectId);
  if (!team) return null;
  if (namedKeyStatus(initiativeId, held.subjectId, item.thread, await keyFingerprint(item.memberPublicKey)) !== 'known') return null;
  const binding = { initiativeId, thread: item.thread, author: item.author };
  const history = new Date(item.createdAt).toISOString();
  const words = await sealTeamTextAsHistory(item.text, binding, history, held.keys, team, item.memberPublicKey);
  const where = item.where !== null ? (await sealTeamTextAsHistory(item.where, binding, history, held.keys, team, item.memberPublicKey, 'meeting-details')).envelope : null;
  return {
    id: item.id, digest: item.digest, bodySealed: words.envelope, inner: words.inner, frankingTag: words.frankingTag, frankingKey: words.frankingKey,
    ...(where !== null ? { whereSealed: where } : {}),
  };
}

// A suggestion: its texts sealed with the document's channel key and franked, then one envelope for the
// team and the writer.
export async function sealSuggestionAsHistory(initiativeId: string, item: HistorySuggestion): Promise<SealedSuggestionItem | null> {
  if (!historyMayBeSealed(initiativeId) || item.base === null) return null;
  const held = heldSession();
  if (!held || held.initiativeId !== initiativeId) return null;
  const keys = keysFor(initiativeId, item.channel);
  const team = sealingEpoch(initiativeId, held.subjectId);
  if (!keys || !team || !(await suggestionMayFollow(initiativeId, held.subjectId, item))) return null;
  const fingerprint = await keyFingerprint(item.writerPublicKey);
  const titleAt = { author: '', parent: null, place: '' };
  const title = await openText(keys, { initiativeId, purpose: 'document-title', channel: item.channel, binding: titleAt }, item.documentTitleSealed)
    .then((t) => (t.ok ? t : openText(keys, { initiativeId, purpose: 'document-title', channel: item.channel, binding: { ...titleAt, ...HISTORY_FIELD, parent: null } }, item.documentTitleSealed)));
  if (!title.ok || !title.parent) return null;
  const writer = `@${item.writerHandle}~${fingerprint}`;
  const binding = { author: writer, parent: title.parent, place: '', history: new Date(item.createdAt).toISOString() };
  const proposal = await sealTextDisclosingKey(keys, { initiativeId, purpose: 'document-suggestion', channel: item.channel, binding }, item.proposed);
  const base = await sealTextDisclosingKey(keys, { initiativeId, purpose: 'document-base', channel: item.channel, binding }, item.base);
  const note = item.note === null ? null : await sealTextDisclosingKey(keys, { initiativeId, purpose: 'document-note', channel: item.channel, binding }, item.note);
  const envelope = await sealSuggestionEnvelope(
    JSON.stringify([proposal.sealed, base.sealed, note?.sealed ?? null]),
    { initiativeId, documentNonce: title.parent, writer },
    team,
    item.writerPublicKey,
  );
  const part = (p: { sealed: string; frankingTag: string; frankingKey: string }) => ({ inner: p.sealed, frankingTag: p.frankingTag, frankingKey: p.frankingKey });
  return { id: item.id, digest: item.digest, suggestionSealed: envelope, proposal: part(proposal), base: part(base), ...(note ? { note: part(note) } : {}) };
}

const TEAM_BATCH = 25;

export interface HistoryProgress {
  total: number;
  done: number;
  finished: boolean;
  waitingDocuments?: number;
}

export const HISTORY_FIELD_PAGE = 50;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function patiently<T>(ask: () => Promise<T>, wait: (ms: number) => Promise<void>): Promise<T> {
  for (let tries = 0; ; tries += 1) {
    try {
      return await ask();
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 429) || tries >= 20) throw err;
      await wait(2_000);
    }
  }
}

// One run: posts, fields, documents, deleted documents' titles, suggestions, then team conversations. An
// item that fails stays plain for the next run. With nothing left, it asks the server to mark the history
// sealed.
export async function sealGroupHistory(
  fetcher: Fetcher,
  initiativeId: string,
  onProgress: (p: HistoryProgress) => void,
  wait: (ms: number) => Promise<void> = pause,
): Promise<HistoryProgress> {
  const markDone = async (): Promise<boolean> => {
    if (V313_SEALED_SINCE === null) return true;
    let done = false;
    try {
      done = (await markHistoryDone(fetcher, initiativeId, V313_SEALED_SINCE)).done === true;
    } catch {
      return false;
    }
    const session = heldSession();
    if (done && session && session.initiativeId === initiativeId) rememberHistoryDone(initiativeId, session.subjectId);
    return done;
  };
  if (!historyMayBeSealed(initiativeId)) {
    return { total: 0, done: 0, finished: heldGroupBegan(initiativeId) === 'created-sealed' ? await markDone() : true };
  }
  const before = V313_SEALED_SINCE!;
  const read = <T,>(ask: () => Promise<T>) => patiently(ask, wait);
  const [start, startFields, startDocuments, startTeam, startSuggestions] = await Promise.all([
    read(() => getHistoryCount(fetcher, initiativeId, before)),
    read(() => getHistoryFields(fetcher, initiativeId)),
    read(() => getHistoryDocuments(fetcher, initiativeId, before)),
    read(() => getHistoryTeam(fetcher, initiativeId, before)),
    read(() => getHistorySuggestions(fetcher, initiativeId, before)),
  ]);
  const followers = startDocuments.items.reduce((n, d) => n + d.suggestions.length, 0);
  const announcements = startDocuments.announcements ?? [];
  const total = start.remaining + startFields.items.length + startDocuments.items.length + followers + announcements.length + (startTeam.remaining ?? startTeam.items.length) + startSuggestions.items.length;
  const progress: HistoryProgress = {
    total, done: 0, finished: total === 0 && start.waiting === 0 && startDocuments.waiting === 0,
    ...(startDocuments.waiting > 0 ? { waitingDocuments: startDocuments.waiting } : {}),
  };
  if (total === 0) {
    if (progress.finished) progress.finished = await markDone();
    onProgress({ ...progress });
    return progress;
  }
  onProgress({ ...progress });
  const add = (n: number) => {
    progress.done = Math.min(progress.total, progress.done + n);
    onProgress({ ...progress });
  };
  let after: Awaited<ReturnType<typeof getHistoryPage>>['next'] = null;
  while (start.remaining > 0) {
    let page: Awaited<ReturnType<typeof getHistoryPage>>;
    try {
      page = await read(() => getHistoryPage(fetcher, initiativeId, after, before));
    } catch {
      break;
    }
    try {
      const sealed = (await Promise.all(page.items.map((item) => sealHistoryItem(initiativeId, item)))).filter((s): s is SealedHistoryItem => s !== null);
      if (sealed.length > 0) add((await sealHistory(fetcher, initiativeId, sealed)).sealed.length);
    } catch {
    }
    if (!page.next) break;
    after = page.next;
  }
  let fields: Array<NonNullable<Awaited<ReturnType<typeof sealHistoryField>>>> = [];
  try {
    fields = (await Promise.all((await read(() => getHistoryFields(fetcher, initiativeId))).items.map((f) => sealHistoryField(initiativeId, f)))).filter(
      (f): f is NonNullable<typeof f> => f !== null,
    );
  } catch {
  }
  for (let at = 0; at < fields.length; at += HISTORY_FIELD_PAGE) {
    try {
      add((await sealHistoryFields(fetcher, initiativeId, fields.slice(at, at + HISTORY_FIELD_PAGE))).sealed.length);
    } catch {
    }
  }
  for (const d of startDocuments.items) {
    try {
      const sealed = await sealDocumentAsHistory(initiativeId, d);
      if (sealed) add((await sealHistoryDocument(fetcher, initiativeId, sealed)).sealed.length);
    } catch {
    }
  }
  for (const a of announcements) {
    try {
      const sealed = await sealAnnouncementAsHistory(initiativeId, a);
      if (sealed) add((await sealHistoryAnnouncement(fetcher, initiativeId, sealed)).sealed.length);
    } catch {
    }
  }
  try {
    for (const item of (await read(() => getHistorySuggestions(fetcher, initiativeId, before))).items) {
      try {
        const sealed = await sealSuggestionAsHistory(initiativeId, item);
        if (sealed) add((await sealHistorySuggestion(fetcher, initiativeId, sealed)).sealed.length);
      } catch {
      }
    }
  } catch {
  }
  for (let page = startTeam; ; ) {
    const sealable = (await Promise.all(page.items.map((m) => sealTeamMessageAsHistory(initiativeId, m).catch(() => null)))).filter((m): m is SealedTeamItem => m !== null);
    for (let at = 0; at < sealable.length; at += TEAM_BATCH) {
      try {
        add((await sealHistoryTeam(fetcher, initiativeId, sealable.slice(at, at + TEAM_BATCH))).sealed.length);
      } catch {
      }
    }
    const next = page.next;
    if (!next) break;
    try {
      page = await read(() => getHistoryTeam(fetcher, initiativeId, before, next));
    } catch {
      break;
    }
  }
  const [end, endFields, endDocuments, endTeam, endSuggestions] = await Promise.all([
    read(() => getHistoryCount(fetcher, initiativeId, before)),
    read(() => getHistoryFields(fetcher, initiativeId)),
    read(() => getHistoryDocuments(fetcher, initiativeId, before)),
    read(() => getHistoryTeam(fetcher, initiativeId, before)),
    read(() => getHistorySuggestions(fetcher, initiativeId, before)),
  ]);
  progress.finished = end.remaining === 0 && end.waiting === 0 && endFields.items.length === 0 && endDocuments.items.length === 0
    && endDocuments.waiting === 0 && endTeam.items.length === 0 && endSuggestions.items.length === 0;
  if (endDocuments.waiting > 0) progress.waitingDocuments = endDocuments.waiting;
  else delete progress.waitingDocuments;
  if (progress.finished) progress.finished = await markDone();
  onProgress({ ...progress });
  return progress;
}
