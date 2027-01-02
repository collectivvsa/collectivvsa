// The team keys in this browser, held in memory only, and which team key this app seals a member's
// conversation to. The organizers' apps take an epoch only by opening its private halves with a room key
// they hold.
import { boundToSession, onSessionEnd } from './sessionEnd';
import { useSyncExternalStore } from 'react';
import { ApiError, type Fetcher } from '../api/client';
import { addTeamKeySecondHalf, createTeamKey, getTeamKeys, postKeyConfirmation, putTeamSigningKey, type TeamKeyEpoch, type TeamKeyState, type TeamSigner } from '../api/teamKeys';
import { heldGroupKeys, heldSession, subscribeGroupKeys } from './groupKeyStore';
import { isHandle } from './handles';
import { confirmKey, forgetSignerChecksBut, knownKeysMark, knownSignersMark, rememberSignerCheck, signerChecked, subscribeKnownKeys, wouldBeChanged } from './knownKeys';
import { keyFingerprint } from './postBinding';
import { checkMakerSignature, lockSigningKey, newSigningKey, signAsMaker, unlockSigningKey, type SigningKey } from './teamSigning';
import { heldRoomKeys, subscribeRoomKeys } from './roomKeyStore';
import { forgetSecondHalves, noteSecondHalves, secondHalfHeld, SecondHalfMissingError } from './secondHalf';
import {
  TEAM_WORDS_LOCKED,
  type TeamBinding,
  type TeamPrivate,
  type TeamWordsPurpose,
  checkKeyConfirmation,
  checkTeamGroupTag,
  checkTeamSignature,
  newTeamKeyPair,
  holdTeamSecondHalf,
  makeTeamSecondHalf,
  openTeamPrivate,
  openTeamTextWithKey,
  sealTeamPrivate,
  signKeyConfirmation,
  signTeamEpoch,
  teamGroupTag,
  teamMessageEpoch,
  teamPublicHalves,
} from './teamKeys';

interface Held {
  initiativeId: string;
  subjectId: string;
  state: TeamKeyState;
  accepted: Map<number, TeamKeyEpoch>;
  check: TeamCheck | null;
  privates: Map<number, TeamPrivate>;
  signing: SigningKey | null;
}

export interface TeamCheck {
  epoch: TeamKeyEpoch;
  tookBefore: boolean;
  signers: TeamSigner[];
}

let held: Held | null = null;
let generation = 0;
let decided = 0;
let decidedOnSigners: number | null = null;
let version = 0;
const listeners = new Set<() => void>();
export function subscribeTeamKeys(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function changed(): void {
  version += 1;
  for (const listener of listeners) listener();
}
export function useTeamKeys(): number {
  return useSyncExternalStore(subscribeTeamKeys, () => version);
}

// Forgotten at every session's end, and whenever the group keys held belong to another member or to
// nobody.
export function forgetTeamKeys(): void {
  generation += 1;
  decidedOnSigners = null;
  opened.clear();
  if (held) {
    held = null;
    changed();
  }
}
onSessionEnd(forgetTeamKeys);
subscribeGroupKeys(() => {
  const session = heldSession();
  if (held && (!session || session.initiativeId !== held.initiativeId || session.subjectId !== held.subjectId)) forgetTeamKeys();
});
let deciding = false;
let decideQueued = false;
subscribeKnownKeys(() => {
  if (!held || held.state.lead) return;
  const mark = knownSignersMark(held.initiativeId, held.subjectId);
  if (mark === null || mark === decidedOnSigners) return;
  decidedOnSigners = mark;
  if (deciding) {
    decideQueued = true;
    return;
  }
  deciding = true;
  void (async () => {
    try {
      do {
        decideQueued = false;
        await decideAgain();
      } while (decideQueued);
    } finally {
      deciding = false;
    }
  })();
});

export function heldTeamKeys(initiativeId: string, subjectId: string): Readonly<Held> | null {
  return held && held.initiativeId === initiativeId && held.subjectId === subjectId ? held : null;
}

export interface OwnKeys {
  initiativeId: string;
  subjectId: string;
  privateKey: CryptoKey;
  publicKey: string;
}

async function tagChecks(initiativeId: string, subjectId: string, e: TeamKeyEpoch): Promise<boolean> {
  const group = heldGroupKeys(initiativeId, subjectId)?.get(e.groupEpoch);
  return Boolean(group && (await checkTeamGroupTag(group, initiativeId, e.groupEpoch, e.epoch, e.publicKey, e.verifyKey, e.groupTag)));
}

// An epoch number the server lists twice is taken for neither listing.
function listedOnce(state: TeamKeyState): TeamKeyEpoch[] {
  const seen = new Map<number, number>();
  for (const e of state.epochs) seen.set(e.epoch, (seen.get(e.epoch) ?? 0) + 1);
  return state.epochs.filter((e) => seen.get(e.epoch) === 1).sort((a, b) => a.epoch - b.epoch);
}

async function listedSigners(state: TeamKeyState): Promise<Map<string, TeamSigner & { fingerprint: string }>> {
  const seen = new Map<string, number>();
  for (const s of state.signers ?? []) seen.set(s.handle, (seen.get(s.handle) ?? 0) + 1);
  const out = new Map<string, TeamSigner & { fingerprint: string }>();
  for (const s of state.signers ?? []) if (isHandle(s.handle) && seen.get(s.handle) === 1) out.set(s.handle, { ...s, fingerprint: await keyFingerprint(s.signPublicKey) });
  return out;
}

// A member's app takes an epoch only if its group-key tag checks and it is signed by the epoch before it,
// as taken, or by someone on the team this member checked. Nothing is taken on first sight.
async function decideForMember(
  initiativeId: string,
  subjectId: string,
  state: TeamKeyState,
  taken: ReadonlyMap<number, TeamKeyEpoch> | null,
): Promise<{ accepted: Map<number, TeamKeyEpoch>; check: TeamCheck | null }> {
  const accepted = new Map<number, TeamKeyEpoch>();
  const epochs = listedOnce(state);
  const listed = new Map(epochs.map((e) => [e.epoch, e]));
  const signers = await listedSigners(state);
  forgetSignerChecksBut(initiativeId, subjectId, new Map([...signers].map(([handle, s]) => [handle, s.fingerprint])));
  const loaded = knownKeysMark(initiativeId, subjectId) !== null;
  const checked = new Set([...signers.values()].filter((s) => signerChecked(initiativeId, subjectId, s.handle, s.fingerprint) === true).map((s) => s.handle));
  const could = new Map<number, Set<string>>();
  for (const e of epochs) {
    if (!(await tagChecks(initiativeId, subjectId, e))) continue;
    const makers = new Set<string>();
    if (e.makerSignature) {
      for (const s of signers.values()) {
        if (await checkMakerSignature(s.signPublicKey, initiativeId, e.epoch, e.publicKey, e.verifyKey, e.makerSignature)) makers.add(s.handle);
      }
    }
    const before = taken?.get(e.epoch - 1) ?? accepted.get(e.epoch - 1) ?? listed.get(e.epoch - 1);
    const follows = Boolean(before && e.signature && (await checkTeamSignature(before.verifyKey, initiativeId, e.epoch, e.publicKey, e.verifyKey, e.signature)));
    const beforeTaken = Boolean(before && (taken?.get(e.epoch - 1) === before || accepted.get(e.epoch - 1) === before));
    if ((follows && beforeTaken) || [...makers].some((h) => checked.has(h))) accepted.set(e.epoch, e);
    could.set(e.epoch, new Set([...makers, ...(follows ? (could.get(e.epoch - 1) ?? []) : [])]));
  }
  const newest = epochs.at(-1);
  const newestTaken = newest && (accepted.has(newest.epoch) || taken?.get(newest.epoch) === newest);
  const vouching = newest ? [...(could.get(newest.epoch) ?? [])].map((h) => signers.get(h)!).map(({ handle, signPublicKey }) => ({ handle, signPublicKey })) : [];
  const check: TeamCheck | null =
    loaded && newest && !newestTaken && vouching.length > 0 && !taken?.has(newest.epoch)
      ? { epoch: newest, tookBefore: accepted.size > 0 || (taken?.size ?? 0) > 0, signers: vouching }
      : null;
  return { accepted, check };
}

// Reads the listing and decides what this app takes. An epoch this tab took stays taken, whatever a later
// listing leaves out.
export async function loadTeamKeys(fetcher: Fetcher, params: OwnKeys): Promise<Readonly<Held>> {
  fetcher = boundToSession(fetcher);
  const mine = generation;
  const state = await getTeamKeys(fetcher, params.initiativeId);
  const taken = held && held.initiativeId === params.initiativeId && held.subjectId === params.subjectId ? held.accepted : null;
  let accepted = new Map<number, TeamKeyEpoch>();
  let check: TeamCheck | null = null;
  const epochs = listedOnce(state);
  const privates = new Map<number, TeamPrivate>();
  const room = heldRoomKeys(params.initiativeId, params.subjectId);
  const openedBefore = held && held.initiativeId === params.initiativeId && held.subjectId === params.subjectId ? held.privates : null;
  for (const e of epochs) {
    const roomKey = room?.get(e.roomEpoch);
    if (!e.sealedPrivate || !roomKey || openedBefore?.has(e.epoch)) continue;
    try {
      privates.set(e.epoch, await openTeamPrivate(e.sealedPrivate, roomKey, params.initiativeId, e.epoch, e.roomEpoch, e));
    } catch {
    }
  }
  for (const e of epochs) {
    const roomKey = room?.get(e.roomEpoch);
    const half = (privates.get(e.epoch) ?? openedBefore?.get(e.epoch))?.ecdhPrivate;
    if (e.second?.sealed && roomKey && half && !secondHalfHeld(half)) {
      await holdTeamSecondHalf({ ...e.second, sealed: e.second.sealed }, half, roomKey, params.initiativeId, e.epoch, e.roomEpoch, e.publicKey).catch(() => undefined);
    }
  }
  if (mine === generation) {
    if (state.readsBoth) noteSecondHalves(epochs);
    else forgetSecondHalves([...epochs, ...(taken?.values() ?? [])].map((e) => e.publicKey));
  }
  if (state.lead) {
    for (const e of epochs) if (privates.has(e.epoch)) accepted.set(e.epoch, e);
  } else {
    ({ accepted, check } = await decideForMember(params.initiativeId, params.subjectId, state, taken));
  }
  const decidedMark = knownSignersMark(params.initiativeId, params.subjectId);
  if (mine === generation) {
    const before = held && held.initiativeId === params.initiativeId && held.subjectId === params.subjectId ? held : null;
    for (const [n, e] of before?.accepted ?? []) accepted.set(n, e);
    for (const [n, p] of before?.privates ?? []) privates.set(n, p);
    const stillCheck = check && !accepted.has(check.epoch.epoch) ? check : null;
    const signing = before?.signing && state.mySigningKey?.publicKey === before.signing.publicKey ? before.signing : null;
    if (!state.lead) decidedOnSigners = decidedMark;
    if (before && sameTeamHeld(before, { state, accepted, privates, check: stillCheck, signing })) return before;
    held = { initiativeId: params.initiativeId, subjectId: params.subjectId, state, accepted, privates, check: stillCheck, signing };
    decided += 1;
    opened.clear();
    changed();
  }
  return held!;
}

function sameTeamHeld(a: Held, b: Pick<Held, 'state' | 'accepted' | 'privates' | 'check' | 'signing'>): boolean {
  const sameTaken = a.accepted.size === b.accepted.size && [...a.accepted].every(([n, e]) => JSON.stringify(b.accepted.get(n)) === JSON.stringify(e));
  const sameHalves = a.privates.size === b.privates.size && [...a.privates].every(([n, p]) => b.privates.get(n) === p);
  return a.signing === b.signing
    && sameTaken
    && sameHalves
    && JSON.stringify(a.check) === JSON.stringify(b.check)
    && JSON.stringify(a.state) === JSON.stringify(b.state);
}

async function decideAgain(): Promise<void> {
  const now = held;
  if (!now || now.state.lead) return;
  const mine = generation;
  const at = decided;
  const { accepted, check } = await decideForMember(now.initiativeId, now.subjectId, now.state, now.accepted);
  if (mine !== generation || at !== decided || held !== now) return;
  const before = now.accepted.size;
  for (const [n, e] of accepted) if (!now.accepted.has(n)) now.accepted.set(n, e);
  const stillCheck = check && !now.accepted.has(check.epoch.epoch) ? check : null;
  if (now.accepted.size === before && JSON.stringify(stillCheck) === JSON.stringify(now.check)) return;
  now.check = stillCheck;
  decided += 1;
  opened.clear();
  changed();
}

// After a matching word check, that person's signing key is remembered as checked, and the team key is
// decided again.
export async function checkSigner(params: Pick<OwnKeys, 'initiativeId' | 'subjectId'>, signer: TeamSigner): Promise<void> {
  const now = heldTeamKeys(params.initiativeId, params.subjectId);
  if (!now?.check?.signers.some((s) => s.handle === signer.handle && s.signPublicKey === signer.signPublicKey)) return;
  rememberSignerCheck(params.initiativeId, params.subjectId, signer.handle, await keyFingerprint(signer.signPublicKey));
  await decideAgain();
}

export type FlyerCheck =
  | 'checked'
  | 'not-enough'
  | 'remembered'
  | 'unknown'
  | 'not-needed'
  | 'later';

// A check from the flyer's QR code: the fingerprint came after the "#", which never reaches the server, so
// the person listed on the team with that signing key counts as checked.
export async function checkSignerFromFlyer(fetcher: Fetcher, params: Pick<OwnKeys, 'initiativeId' | 'subjectId'>, fingerprint: string): Promise<FlyerCheck> {
  fetcher = boundToSession(fetcher);
  if (knownKeysMark(params.initiativeId, params.subjectId) === null) return 'later';
  const now = heldTeamKeys(params.initiativeId, params.subjectId);
  const state = now?.state ?? (await getTeamKeys(fetcher, params.initiativeId));
  if (state.lead) return 'not-needed';
  const match = [...(await listedSigners(state)).values()].find((s) => s.fingerprint === fingerprint);
  if (!match) return 'unknown';
  rememberSignerCheck(params.initiativeId, params.subjectId, match.handle, fingerprint);
  if (!now) return 'remembered';
  await decideAgain();
  const after = heldTeamKeys(params.initiativeId, params.subjectId);
  return after && !after.check ? 'checked' : 'not-enough';
}

// The app of someone on the organizing team signs a member's changed key with the newest team key it
// holds, for the server to keep.
export async function confirmKeyForTeam(fetcher: Fetcher, params: Pick<OwnKeys, 'initiativeId' | 'subjectId'>, handle: string, fingerprint: string): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  const now = heldTeamKeys(params.initiativeId, params.subjectId);
  if (!now?.state.lead) return false;
  const epoch = [...now.privates.keys()].sort((a, b) => b - a)[0];
  if (epoch === undefined) return false;
  try {
    const signature = await signKeyConfirmation(now.privates.get(epoch)!, params.initiativeId, handle, fingerprint);
    await postKeyConfirmation(fetcher, params.initiativeId, { handle, fingerprint, epoch, signature });
    return true;
  } catch {
    return false;
  }
}

// A confirmation is taken only when it is signed by a team epoch this app took, and only for a key that
// would otherwise read as changed.
export async function applyTeamConfirmations(params: Pick<OwnKeys, 'initiativeId' | 'subjectId'>): Promise<number> {
  const now = heldTeamKeys(params.initiativeId, params.subjectId);
  if (!now) return 0;
  let taken = 0;
  for (const c of now.state.confirmations ?? []) {
    if (wouldBeChanged(params.initiativeId, params.subjectId, c.handle, c.fingerprint) !== true) continue;
    const epoch = now.accepted.get(c.epoch);
    if (!epoch) continue;
    if (!(await checkKeyConfirmation(epoch.verifyKey, params.initiativeId, c.handle, c.fingerprint, c.signature))) continue;
    if (heldTeamKeys(params.initiativeId, params.subjectId) !== now) return taken;
    confirmKey(params.initiativeId, params.subjectId, c.handle, c.fingerprint);
    taken += 1;
  }
  return taken;
}

export function heldSigningKey(initiativeId: string, subjectId: string): SigningKey | null {
  return heldTeamKeys(initiativeId, subjectId)?.signing ?? null;
}

// For someone on the organizing team: opens their signing key with their own key pair, or makes, locks and
// keeps a new one.
export function ensureSigningKey(fetcher: Fetcher, params: OwnKeys): Promise<SigningKey | null> {
  const now = heldTeamKeys(params.initiativeId, params.subjectId);
  if (!now?.state.lead) return Promise.resolve(null);
  if (now.signing) return Promise.resolve(now.signing);
  if (ensuring && ensuring.generation === generation) return ensuring.promise;
  const promise = openOrMakeSigningKey(fetcher, params).finally(() => {
    if (ensuring?.promise === promise) ensuring = null;
  });
  ensuring = { generation, promise };
  return promise;
}
let ensuring: { generation: number; promise: Promise<SigningKey | null> } | null = null;

async function openOrMakeSigningKey(fetcher: Fetcher, params: OwnKeys): Promise<SigningKey | null> {
  fetcher = boundToSession(fetcher);
  const now = heldTeamKeys(params.initiativeId, params.subjectId);
  if (!now?.state.lead) return null;
  const mine = generation;
  const kept = now.state.mySigningKey;
  let signing: SigningKey | null = null;
  if (kept) {
    try {
      signing = await unlockSigningKey(kept.privateLocked, kept.publicKey, params.privateKey, params.publicKey, params.initiativeId);
    } catch (err) {
      if (err instanceof SecondHalfMissingError) return null;
      signing = null;
    }
  }
  if (!signing) {
    const made = await newSigningKey();
    const privateLocked = await lockSigningKey(made.pair.privateKey, made.publicKey, params.privateKey, params.publicKey, params.initiativeId);
    if (mine !== generation) return null;
    try {
      await putTeamSigningKey(fetcher, params.initiativeId, { publicKey: made.publicKey, privateLocked, replaces: kept?.publicKey ?? null });
      signing = await unlockSigningKey(privateLocked, made.publicKey, params.privateKey, params.publicKey, params.initiativeId);
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 409)) throw err;
      const latest = (await getTeamKeys(fetcher, params.initiativeId)).mySigningKey;
      if (!latest) return null;
      try {
        signing = await unlockSigningKey(latest.privateLocked, latest.publicKey, params.privateKey, params.publicKey, params.initiativeId);
      } catch {
        return null;
      }
    }
  }
  const again = held && held.initiativeId === params.initiativeId && held.subjectId === params.subjectId ? held : null;
  if (mine !== generation || !again) return null;
  again.signing = signing;
  changed();
  return signing;
}

const newestHeld = (keys: ReadonlyMap<number, CryptoKey> | null | undefined) => (keys && keys.size > 0 ? Math.max(...keys.keys()) : null);

async function vouchedFor(initiativeId: string, e: TeamKeyEpoch, signers: readonly TeamSigner[]): Promise<boolean> {
  if (!e.makerSignature) return false;
  for (const s of signers) if (await checkMakerSignature(s.signPublicKey, initiativeId, e.epoch, e.publicKey, e.verifyKey, e.makerSignature)) return true;
  return false;
}

// The organizers' apps make the first epoch, the next when due, or a fresh one: a new pair, its private
// halves sealed under the newest room key, tagged under the newest group key, and signed.
export async function keepTeamKeyCurrent(fetcher: Fetcher, params: OwnKeys): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  const now = heldTeamKeys(params.initiativeId, params.subjectId);
  if (!now?.state.lead) return false;
  const signing = await ensureSigningKey(fetcher, params).catch(() => null);
  if (!signing) return false;
  const room = heldRoomKeys(params.initiativeId, params.subjectId);
  const group = heldGroupKeys(params.initiativeId, params.subjectId);
  const roomEpoch = newestHeld(room);
  const groupEpoch = newestHeld(group);
  if (roomEpoch === null || groupEpoch === null) return false;
  const newest = now.state.epochs.at(-1);
  const takenNewest = Math.max(0, ...now.accepted.keys());
  if (takenNewest > (newest?.epoch ?? 0)) return false;
  const newestRoomKey = newest ? room?.get(newest.roomEpoch) : undefined;
  if (newest?.sealedPrivate && !newest.second && newestRoomKey && now.accepted.has(newest.epoch) && secondHalfHeld(params.privateKey)) {
    const second = await makeTeamSecondHalf(newest.sealedPrivate, newestRoomKey, params.initiativeId, newest.epoch, newest.roomEpoch, newest);
    try {
      await addTeamKeySecondHalf(fetcher, params.initiativeId, newest.epoch, second);
      return true;
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 409)) throw err;
    }
  }
  let signWith: TeamPrivate | undefined;
  if (newest) {
    if (now.state.canRestart) signWith = undefined;
    else if (!now.privates.has(newest.epoch)) return false;
    else if (now.state.renewDue ? roomEpoch > newest.roomEpoch : !(await vouchedFor(params.initiativeId, newest, now.state.signers ?? []))) {
      signWith = now.privates.get(newest.epoch);
    } else return false;
  }
  const epoch = (newest?.epoch ?? 0) + 1;
  const pair = await newTeamKeyPair();
  const halves = await teamPublicHalves(pair);
  try {
    await createTeamKey(fetcher, params.initiativeId, {
      epoch,
      ...halves,
      sealedPrivate: await sealTeamPrivate(pair, room!.get(roomEpoch)!, params.initiativeId, epoch, roomEpoch),
      roomEpoch,
      groupEpoch,
      groupTag: await teamGroupTag(group!.get(groupEpoch)!, params.initiativeId, groupEpoch, epoch, halves.publicKey, halves.verifyKey),
      ...(signWith ? { signature: await signTeamEpoch(signWith, params.initiativeId, epoch, halves.publicKey, halves.verifyKey) } : {}),
      makerSignature: await signAsMaker(signing, params.initiativeId, epoch, halves.publicKey, halves.verifyKey),
    });
  } catch {
    return false;
  }
  return true;
}

// A new message is sealed only to the newest epoch, and only if this app took it. Otherwise nothing is
// sealed.
export function sealingEpoch(initiativeId: string, subjectId: string): TeamKeyEpoch | null {
  const now = heldTeamKeys(initiativeId, subjectId);
  if (!now) return null;
  const newestNumber = Math.max(0, ...now.state.epochs.map((e) => e.epoch), ...now.accepted.keys());
  return now.accepted.get(newestNumber) ?? null;
}

// Opened team messages are kept in memory only, and dropped with the keys.
export type OpenedTeam = { state: 'pending' } | { state: 'open'; text: string; authorKey: string | null } | { state: 'locked' } | { state: 'unreadable' };
const opened = new Map<string, OpenedTeam>();
const retry = () => {
  for (const [k, v] of opened) if (v.state === 'locked' || v.state === 'pending') opened.delete(k);
  changed();
};
subscribeRoomKeys(retry);
subscribeGroupKeys(retry);

// The organizers' apps open a message with the team's private half of its epoch, and the member whose
// conversation it is opens it with their own key.
export function openedTeamMessage(
  sealed: string,
  binding: TeamBinding,
  own: OwnKeys | null,
  asMember: boolean,
  purpose: TeamWordsPurpose = 'team-message',
  history: { createdAt: string; frankingTag?: string } | null = null,
): OpenedTeam {
  const key = JSON.stringify([binding.initiativeId, binding.thread, binding.author, binding.at ?? null, asMember, purpose, history?.createdAt ?? null, history?.frankingTag ?? null, sealed]);
  const known = opened.get(key);
  if (known) return known;
  const epoch = teamMessageEpoch(sealed);
  const now = own ? heldTeamKeys(own.initiativeId, own.subjectId) : null;
  const privateKey = !own || epoch === null ? null : asMember ? own.privateKey : (now?.privates.get(epoch)?.ecdhPrivate ?? null);
  if (epoch === null) {
    const bad: OpenedTeam = { state: 'unreadable' };
    opened.set(key, bad);
    return bad;
  }
  const groupKeys = own ? heldGroupKeys(own.initiativeId, own.subjectId) : null;
  if (!privateKey || !groupKeys || groupKeys.size === 0) {
    const locked: OpenedTeam = { state: 'locked' };
    opened.set(key, locked);
    return locked;
  }
  const pending: OpenedTeam = { state: 'pending' };
  opened.set(key, pending);
  const mine = generation;
  void openTeamTextWithKey(sealed, binding, privateKey, asMember ? 'member' : 'team', groupKeys, purpose, history ? { history: new Date(history.createdAt).toISOString(), frankingTag: history.frankingTag } : {}).then(
    ({ text, authorKey }) => {
      if (mine !== generation || opened.get(key) !== pending) return;
      opened.set(key, { state: 'open', text, authorKey });
      changed();
    },
    (err: unknown) => {
      if (mine !== generation || opened.get(key) !== pending) return;
      opened.set(key, err instanceof Error && err.message === TEAM_WORDS_LOCKED ? { state: 'locked' } : { state: 'unreadable' });
      changed();
    },
  );
  return pending;
}
