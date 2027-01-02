// The group's keys in this browser, held in memory only, for the signed-in member of one group, and
// forgotten when the session ends. Besides keys it makes, this app keeps a key only from the member's own
// copy or from a hand-over that passes the invite words checks.
import { boundToSession, onSessionEnd } from './sessionEnd';
import { ApiError, type Fetcher } from '../api/client';
import {
  answerGroupKeyRequest,
  grantGroupKeyRequest,
  askForGroupKey,
  askForNextGroupKeyInAdvance,
  getGroupKeyAdvanceRequests,
  createFirstGroupKey,
  createNextGroupKey,
  getGroupKeyRequests,
  getGroupKeys,
  restartGroupKey,
  storeOwnGroupKeyCopies,
  type GroupKeyState,
} from '../api/groupKeys';
import {
  handOverGroupKey,
  lockInviteSecret,
  lockOwnGroupKey,
  lockOwnWords,
  newGroupKey,
  openHandedOver,
  openInviteSecret,
  openOwnGroupKey,
  openOwnWords,
} from './groupKeys';
import { secondHalfHeld, SecondHalfMissingError } from './secondHalf';
import { checkInviteProof, inviteLockText, inviteProof, inviteProofKey, inviteSecretFromText, inviteSecretText, lockTextSaysCreatedSealed, newInviteSecret } from './inviteWords';

interface Held {
  initiativeId: string;
  subjectId: string;
  keys: Map<number, CryptoKey>;
  invite: { text: string; proofKey: CryptoKey } | null;
  createdSealed: boolean | null;
  groupHasKey: boolean;
  unsaved: ReadonlySet<number>;
  heldThrough: number | null;
}

export function heldThroughOf(live: readonly number[], keys: ReadonlyMap<number, CryptoKey>): number | null {
  let through: number | null = null;
  for (const e of [...live].sort((a, b) => a - b)) {
    if (!keys.has(e)) break;
    through = e;
  }
  return through;
}

let held: Held | null = null;
let epoch = 0;

function sameHeld(a: Held, b: Held): boolean {
  const sameKeys = a.keys.size === b.keys.size && [...a.keys].every(([e, k]) => b.keys.get(e) === k);
  const sameUnsaved = a.unsaved.size === b.unsaved.size && [...a.unsaved].every((e) => b.unsaved.has(e));
  return sameKeys && sameUnsaved && a.invite?.text === b.invite?.text && a.createdSealed === b.createdSealed && a.groupHasKey === b.groupHasKey
    && a.heldThrough === b.heldThrough;
}

export function heldGroupKeys(initiativeId: string, subjectId: string): ReadonlyMap<number, CryptoKey> | null {
  return held && held.initiativeId === initiativeId && held.subjectId === subjectId ? held.keys : null;
}

const listeners = new Set<() => void>();
export function subscribeGroupKeys(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function changed(): void {
  for (const listener of listeners) listener();
}

export function heldSession(): { initiativeId: string; subjectId: string; keys: ReadonlyMap<number, CryptoKey> } | null {
  return held ? { initiativeId: held.initiativeId, subjectId: held.subjectId, keys: held.keys } : null;
}

let nextMarkAt: number | null = null;
export function nextHandOverMark(): number | null {
  return nextMarkAt;
}

// Forgets the keys, the invite words and the key worked out from the words the member entered.
export function forgetGroupKeys(): void {
  epoch += 1;
  held = null;
  enteredWords = null;
  nextMarkAt = null;
  changed();
}

onSessionEnd(forgetGroupKeys);

interface MemberKeys {
  initiativeId: string;
  subjectId: string;
  privateKey: CryptoKey;
  publicKey: string;
}

let enteredWords: { initiativeId: string; subjectId: string; wordsLocked: string; key: CryptoKey | null } | null = null;

async function enteredWordsKey(request: GroupKeyState['request'], params: MemberKeys): Promise<CryptoKey | null> {
  if (!request?.wordsLocked) return null;
  const cached = enteredWords;
  if (cached && cached.initiativeId === params.initiativeId && cached.subjectId === params.subjectId && cached.wordsLocked === request.wordsLocked) {
    return cached.key;
  }
  const mine = epoch;
  let key: CryptoKey | null = null;
  try {
    const secret = inviteSecretFromText(await openOwnWords(request.wordsLocked, params.privateKey, params.publicKey, params.initiativeId));
    key = secret ? await inviteProofKey(secret, params.initiativeId) : null;
  } catch {
    key = null;
  }
  if (mine === epoch) enteredWords = { initiativeId: params.initiativeId, subjectId: params.subjectId, wordsLocked: request.wordsLocked, key };
  return key;
}

// Opens the member's own copies and ignores a copy in any other form. A hand-over is kept only if its tag
// checks against the words the member entered and its key opens the words locked under its epoch, and it
// is then saved as the member's own copy.
export async function loadGroupKeys(
  fetcher: Fetcher,
  params: MemberKeys,
): Promise<{
  held: number[];
  groupHasKey: boolean;
  request: 'waiting' | 'granted' | 'refused' | null;
  holdsLatest: boolean;
  renewDue: boolean;
  missing: number[];
  nobodyHolds: boolean;
  canRestart: boolean;
  visibleInMs: number | null;
  askInAdvance: boolean;
}> {
  fetcher = boundToSession(fetcher);
  const mine = epoch;
  const already = held && held.initiativeId === params.initiativeId && held.subjectId === params.subjectId ? held.heldThrough : null;
  const state = await getGroupKeys(fetcher, params.initiativeId, already);
  if (state.secondHalf && !secondHalfHeld(params.privateKey)) throw new SecondHalfMissingError();
  const before = held && held.initiativeId === params.initiativeId && held.subjectId === params.subjectId ? held : null;
  const keys = new Map<number, CryptoKey>(before?.keys ?? []);
  for (const grant of state.grants) {
    try {
      if (/^s[12]\./.test(grant.sealedKey) && !keys.has(grant.epoch)) {
        keys.set(grant.epoch, await openOwnGroupKey(grant.sealedKey, params.privateKey, params.publicKey, params.initiativeId, grant.epoch));
      }
    } catch {
    }
  }
  const request = state.request;
  const handOvers = request?.status === 'waiting' ? request.answers.flatMap((a) => a.handOvers) : [];
  const newlyTrusted: Array<{ epoch: number; key: CryptoKey }> = [];
  const wordsKey = handOvers.some((h) => !keys.has(h.epoch)) ? await enteredWordsKey(request, params) : null;
  if (wordsKey) {
    for (const handOver of handOvers) {
      const locked = state.epochs.find((e) => e.epoch === handOver.epoch);
      if (keys.has(handOver.epoch) || !locked) continue;
      try {
        const key = await openHandedOver(handOver.sealedKey, params.privateKey, params.publicKey, params.initiativeId, handOver.epoch, wordsKey);
        await openInviteSecret(key, locked.inviteSecretLocked, params.initiativeId, handOver.epoch);
        keys.set(handOver.epoch, key);
        newlyTrusted.push({ epoch: handOver.epoch, key });
      } catch {
      }
    }
  }
  let invite: Held['invite'] = null;
  let createdSealed: boolean | null = null;
  const trusted = [...keys.keys()].sort((a, b) => a - b);
  const earliestTrusted = trusted[0];
  const first = earliestTrusted === undefined ? undefined : state.epochs.find((e) => e.epoch === earliestTrusted);
  if (first) {
    try {
      const text = await openInviteSecret(keys.get(first.epoch)!, first.inviteSecretLocked, params.initiativeId, first.epoch);
      createdSealed = lockTextSaysCreatedSealed(text);
      const secret = inviteSecretFromText(text);
      if (secret) invite = before?.invite?.text === text ? before.invite : { text, proofKey: await inviteProofKey(secret, params.initiativeId) };
    } catch {
    }
  }
  const wordsHeld = invite ?? before?.invite ?? null;
  if (wordsHeld) {
    for (const copy of state.renewalCopies ?? []) {
      const locked = state.epochs.find((e) => e.epoch === copy.epoch);
      if (keys.has(copy.epoch) || !locked) continue;
      try {
        const key = await openHandedOver(copy.sealedKey, params.privateKey, params.publicKey, params.initiativeId, copy.epoch, wordsHeld.proofKey);
        await openInviteSecret(key, locked.inviteSecretLocked, params.initiativeId, copy.epoch);
        keys.set(copy.epoch, key);
        newlyTrusted.push({ epoch: copy.epoch, key });
      } catch {
      }
    }
  }
  const retried = [...(before?.unsaved ?? [])].filter((e) => keys.has(e) && !newlyTrusted.some((n) => n.epoch === e));
  const toSave = [...newlyTrusted, ...retried.map((e) => ({ epoch: e, key: keys.get(e)! }))];
  let kept = false;
  const unsaved = new Set<number>();
  if (toSave.length > 0 && mine === epoch) {
    try {
      const copies = [];
      for (const { epoch: e, key } of toSave) {
        copies.push({ epoch: e, sealedKey: await lockOwnGroupKey(key, params.privateKey, params.publicKey, params.initiativeId, e) });
      }
      await storeOwnGroupKeyCopies(fetcher, params.initiativeId, copies);
      kept = true;
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 409)) for (const { epoch: e } of toSave) unsaved.add(e);
    }
  }
  const newestEpoch = state.newestEpoch !== undefined ? state.newestEpoch : state.epochs.length > 0 ? Math.max(...state.epochs.map((e) => e.epoch)) : null;
  let groupHasKey = newestEpoch !== null || keys.size > 0;
  if (mine === epoch) {
    const now = held && held.initiativeId === params.initiativeId && held.subjectId === params.subjectId ? held : null;
    for (const [e, key] of now?.keys ?? []) keys.set(e, key);
    groupHasKey ||= now?.groupHasKey === true;
    for (const e of now?.unsaved ?? []) if (!toSave.some((t) => t.epoch === e)) unsaved.add(e);
    const next: Held = {
      initiativeId: params.initiativeId,
      subjectId: params.subjectId,
      keys,
      invite: invite ?? now?.invite ?? null,
      createdSealed: createdSealed === true || now?.createdSealed === true ? true : (createdSealed ?? now?.createdSealed ?? null),
      groupHasKey,
      unsaved,
      heldThrough: heldThroughOf(state.liveEpochs ?? state.epochs.map((e) => e.epoch), keys),
    };
    if (!now || !sameHeld(now, next)) {
      held = next;
      changed();
    }
  }
  const live = state.liveEpochs ?? state.epochs.map((e) => e.epoch);
  const newestLive = live.length > 0 ? Math.max(...live) : undefined;
  const shown = !request
    ? null
    : request.status === 'granted' || (kept && live.length > 0 && live.every((e) => keys.has(e)))
      ? 'granted'
      : request.answers.some((a) => a.decision === 'refuse') ? 'refused' : 'waiting';
  return {
    held: [...keys.keys()].sort((a, b) => a - b),
    groupHasKey,
    request: shown,
    holdsLatest: newestLive !== undefined && keys.has(newestLive),
    renewDue: state.renewDue === true && newestLive !== undefined && keys.has(newestLive),
    missing: live.filter((e) => !keys.has(e)),
    nobodyHolds: newestEpoch !== null && live.length === 0,
    canRestart: state.canRestart === true && newestEpoch !== null && live.length === 0,
    visibleInMs: shown === 'waiting' && typeof request?.visibleInMs === 'number' ? request.visibleInMs : null,
    askInAdvance: state.advanceRequest === false && (invite ?? before?.invite) != null
      && live.length > 0 && live.every((e) => keys.has(e)),
  };
}

// Asks in advance for the group's next key, with a proof made from the invite words, so the app that
// renews the key can leave this member a copy at once.
export async function askForNextInAdvance(fetcher: Fetcher, params: MemberKeys): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  if (!held || held.initiativeId !== params.initiativeId || held.subjectId !== params.subjectId || !held.invite) return false;
  await askForNextGroupKeyInAdvance(fetcher, params.initiativeId, { proof: await inviteProof(held.invite.proofKey, params.initiativeId, params.publicKey) });
  return true;
}

// At a renewal, a request made in advance gets a copy of the new key only if its proof checks against the
// invite words this app holds.
async function advanceRequestsChecked(fetcher: Fetcher, initiativeId: string, proofKey: CryptoKey): Promise<Array<{ handle: string; publicKey: string }>> {
  let requests: Array<{ handle: string; publicKey: string; proof: string }>;
  try {
    requests = (await getGroupKeyAdvanceRequests(fetcher, initiativeId)).requests;
  } catch {
    return [];
  }
  const checked: Array<{ handle: string; publicKey: string }> = [];
  for (const r of requests) {
    if (await checkInviteProof(proofKey, initiativeId, r.publicKey, r.proof)) checked.push({ handle: r.handle, publicKey: r.publicKey });
  }
  return checked;
}

const SEAL_BATCH = 50;

async function sealForEach(
  key: CryptoKey,
  askers: ReadonlyArray<{ handle: string; publicKey: string }>,
  initiativeId: string,
  epoch: number,
  proofKey: CryptoKey,
): Promise<Array<{ handle: string; sealedKey: string }>> {
  const copies: Array<{ handle: string; sealedKey: string }> = [];
  for (let i = 0; i < askers.length; i += SEAL_BATCH) {
    const batch = askers.slice(i, i + SEAL_BATCH);
    copies.push(...await Promise.all(batch.map(async (a) => ({ handle: a.handle, sealedKey: await handOverGroupKey(key, a.publicKey, initiativeId, epoch, proofKey) }))));
  }
  return copies;
}

// A fresh key with new invite words, for when nobody who can sign in holds any of the group's keys. Never
// made while this tab holds one. What was sealed under the old keys stays unreadable.
export async function startFreshGroupKey(fetcher: Fetcher, params: MemberKeys): Promise<number[] | null> {
  fetcher = boundToSession(fetcher);
  const mine = epoch;
  if ((heldGroupKeys(params.initiativeId, params.subjectId)?.size ?? 0) > 0) return null;
  const state = await getGroupKeys(fetcher, params.initiativeId);
  const next = Math.max(0, ...state.epochs.map((e) => e.epoch)) + 1;
  if (next < 2) return null;
  const groupKey = await newGroupKey();
  const secret = newInviteSecret();
  const text = inviteLockText(secret, true);
  try {
    await restartGroupKey(fetcher, params.initiativeId, {
      epoch: next,
      inviteSecretLocked: await lockInviteSecret(groupKey, text, params.initiativeId, next),
      sealedKey: await lockOwnGroupKey(groupKey, params.privateKey, params.publicKey, params.initiativeId, next),
    });
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'group_key_held' || code === 'epoch_not_next') return null;
    throw err;
  }
  const proofKey = await inviteProofKey(secret, params.initiativeId);
  if (mine === epoch) {
    held = { initiativeId: params.initiativeId, subjectId: params.subjectId, keys: new Map([[next, groupKey]]), invite: { text, proofKey }, createdSealed: true, groupHasKey: true, unsaved: new Set(), heldThrough: null };
    changed();
  }
  return secret;
}

// Renewal, when the server says one is due: an app holding the newest key makes a new key, locks the same
// invite words under it, and seals copies for members whose advance request checked.
export async function renewGroupKey(fetcher: Fetcher, params: MemberKeys): Promise<'made' | 'taken' | 'not_due'> {
  fetcher = boundToSession(fetcher);
  const mine = epoch;
  if (!held || held.initiativeId !== params.initiativeId || held.subjectId !== params.subjectId || !held.invite) return 'not_due';
  const { text, proofKey } = held.invite;
  const askers = await advanceRequestsChecked(fetcher, params.initiativeId, proofKey);
  const attempt = async (number: number): Promise<{ number: number; groupKey: CryptoKey } | 'not_next' | 'not_due' | 'taken'> => {
    const key = await newGroupKey();
    try {
      const copies = await sealForEach(key, askers, params.initiativeId, number, proofKey);
      await createNextGroupKey(fetcher, params.initiativeId, {
        epoch: number,
        inviteSecretLocked: await lockInviteSecret(key, text, params.initiativeId, number),
        sealedKey: await lockOwnGroupKey(key, params.privateKey, params.publicKey, params.initiativeId, number),
        ...(copies.length > 0 ? { copies } : {}),
      });
      return { number, groupKey: key };
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'epoch_not_next') return 'not_next';
      if (code === 'renewal_not_due') return 'not_due';
      if (code === 'no_group_key') return 'taken';
      throw err;
    }
  };
  let made = await attempt(Math.max(0, ...held.keys.keys()) + 1);
  if (made === 'not_next') {
    const state = await getGroupKeys(fetcher, params.initiativeId);
    const latest = Math.max(0, ...state.epochs.map((e) => e.epoch));
    made = latest + 1 > Math.max(0, ...held.keys.keys()) + 1 ? await attempt(latest + 1) : 'taken';
    if (made === 'not_next') made = 'taken';
  }
  if (typeof made === 'string') return made === 'not_due' ? 'not_due' : 'taken';
  const { number: next, groupKey } = made;
  if (mine === epoch && held && held.initiativeId === params.initiativeId && held.subjectId === params.subjectId) {
    held = { ...held, keys: new Map([...held.keys, [next, groupKey]]) };
    changed();
  }
  return 'made';
}

export async function askWithHeldWords(fetcher: Fetcher, params: MemberKeys): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  const secret = heldInviteSecret(params.initiativeId, params.subjectId);
  if (!secret) return false;
  await askWithWords(fetcher, { ...params, secret });
  return true;
}

// The group's first key and its invite words, made in the browser. The server is sent only the invite
// words locked under the key and the maker's own sealed copy of the key.
export async function makeFirstGroupKey(fetcher: Fetcher, params: MemberKeys, createdSealed: boolean): Promise<number[] | null> {
  fetcher = boundToSession(fetcher);
  const mine = epoch;
  if (held && held.initiativeId === params.initiativeId && held.subjectId === params.subjectId && held.groupHasKey) return null;
  const groupKey = await newGroupKey();
  const secret = newInviteSecret();
  const text = inviteLockText(secret, createdSealed);
  try {
    await createFirstGroupKey(fetcher, params.initiativeId, {
      inviteSecretLocked: await lockInviteSecret(groupKey, text, params.initiativeId, 1),
      sealedKey: await lockOwnGroupKey(groupKey, params.privateKey, params.publicKey, params.initiativeId, 1),
    });
  } catch (err) {
    if ((err as { code?: string }).code === 'group_key_exists') return null;
    throw err;
  }
  const proofKey = await inviteProofKey(secret, params.initiativeId);
  if (mine === epoch) {
    held = { initiativeId: params.initiativeId, subjectId: params.subjectId, keys: new Map([[1, groupKey]]), invite: { text, proofKey }, createdSealed, groupHasKey: true, unsaved: new Set(), heldThrough: null };
    changed();
  }
  return secret;
}

export function heldGroupBegan(initiativeId: string): 'created-sealed' | 'before-sealing' | null {
  if (!held || held.initiativeId !== initiativeId || held.createdSealed === null) return null;
  return held.createdSealed ? 'created-sealed' : 'before-sealing';
}

export function heldGroupHasKey(initiativeId: string): boolean | null {
  return held && held.initiativeId === initiativeId ? held.groupHasKey : null;
}

const createdSealedHere = new Set<string>();
export function noteGroupCreatedSealed(initiativeId: string): void {
  createdSealedHere.add(initiativeId);
}
export function groupCreatedSealedHere(initiativeId: string): boolean {
  return createdSealedHere.has(initiativeId);
}

export function heldInviteSecret(initiativeId: string, subjectId: string): number[] | null {
  if (!held || held.initiativeId !== initiativeId || held.subjectId !== subjectId || !held.invite) return null;
  return inviteSecretFromText(held.invite.text);
}

// A newcomer's request: the proof, and the words sealed to their own key so their app can check the
// hand-over later. The words themselves are not sent.
export async function askWithWords(fetcher: Fetcher, params: Omit<MemberKeys, 'subjectId'> & { secret: readonly number[] }): Promise<void> {
  fetcher = boundToSession(fetcher);
  const key = await inviteProofKey(params.secret, params.initiativeId);
  await askForGroupKey(fetcher, params.initiativeId, {
    proof: await inviteProof(key, params.initiativeId, params.publicKey),
    wordsLocked: await lockOwnWords(inviteSecretText(params.secret), params.privateKey, params.publicKey, params.initiativeId),
  });
}

// Answers waiting newcomers: a request whose proof checks gets this app's epochs (only those it lacks,
// when listed) sealed to its public key, and one that does not is refused.
export async function handOverWaiting(fetcher: Fetcher, initiativeId: string, subjectId: string): Promise<number> {
  fetcher = boundToSession(fetcher);
  if (!held || held.initiativeId !== initiativeId || held.subjectId !== subjectId || !held.invite || held.keys.size === 0) return 0;
  const { keys, invite } = held;
  const { requests, nextMarkInMs } = await getGroupKeyRequests(fetcher, initiativeId);
  nextMarkAt = typeof nextMarkInMs === 'number' ? Date.now() + nextMarkInMs : null;
  let answered = 0;
  for (const request of requests) {
    const ok = await checkInviteProof(invite.proofKey, initiativeId, request.publicKey, request.proof);
    try {
      if (ok) {
        const grants = [];
        const lacking = Array.isArray(request.lacks) ? new Set(request.lacks) : null;
        for (const [e, key] of [...keys.entries()].sort((a, b) => a[0] - b[0])) {
          if (lacking && !lacking.has(e)) continue;
          grants.push({ epoch: e, sealedKey: await handOverGroupKey(key, request.publicKey, initiativeId, e, invite.proofKey) });
        }
        if (grants.length === 0) continue;
        await grantGroupKeyRequest(fetcher, initiativeId, request.id, grants);
      } else {
        await answerGroupKeyRequest(fetcher, initiativeId, request.id, { decision: 'refuse' });
      }
      answered += 1;
    } catch {
    }
  }
  return answered;
}
