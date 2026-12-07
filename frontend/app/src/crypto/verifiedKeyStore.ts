import { boundToSession, onSessionEnd } from './sessionEnd';
import type { Fetcher } from '../api/client';
import {
  askForVerifiedKeyAsLead,
  askForVerifiedKeys,
  createFirstVerifiedKey,
  askForNextVerifiedKeyInAdvance,
  createNextVerifiedKey,
  getVerifiedKeyAdvanceRequests,
  getVerifiedKeyRequests,
  getVerifiedKeys,
  leaveVerifiedKeyCopies,
  restartVerifiedKeyRequest,
  storeOwnVerifiedKeyCopies,
  type VerifiedKeyState,
} from '../api/verifiedKeys';
import { heldGroupKeys, heldSession, subscribeGroupKeys } from './groupKeyStore';
import { heldRoomKeys } from './roomKeyStore';
import {
  checkLeadRequestProof,
  checkRoomRequestProof,
  handOverRoomKey,
  leadRequestProof,
  leadTagKey,
  lockOwnRoomKey,
  newRoomKey,
  openOwnRoomKey,
  openRoomHandOver,
  renewalTagKey,
  roomRequestProof,
  roomTagKey,
} from './roomKeys';

interface Held {
  initiativeId: string;
  subjectId: string;
  keys: Map<number, CryptoKey>;
}

let held: Held | null = null;
let generation = 0;

const listeners = new Set<() => void>();
export function subscribeVerifiedKeys(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function changed(): void {
  for (const listener of listeners) listener();
}

export function heldVerifiedKeys(initiativeId: string, subjectId: string): ReadonlyMap<number, CryptoKey> | null {
  return held && held.initiativeId === initiativeId && held.subjectId === subjectId ? held.keys : null;
}

export function forgetVerifiedKeys(): void {
  generation += 1;
  if (held) {
    held = null;
    changed();
  }
}
onSessionEnd(forgetVerifiedKeys);

subscribeGroupKeys(() => {
  const session = heldSession();
  if (held && (!session || session.initiativeId !== held.initiativeId || session.subjectId !== held.subjectId)) forgetVerifiedKeys();
});

export interface OwnKeys {
  initiativeId: string;
  subjectId: string;
  privateKey: CryptoKey;
  publicKey: string;
}

function hold(params: OwnKeys, keys: ReadonlyMap<number, CryptoKey>, mine: number): void {
  if (mine !== generation) return;
  let added = false;
  if (!held || held.initiativeId !== params.initiativeId || held.subjectId !== params.subjectId) {
    held = { initiativeId: params.initiativeId, subjectId: params.subjectId, keys: new Map() };
    added = true;
  }
  for (const [epoch, key] of keys) {
    if (held.keys.has(epoch)) continue;
    held.keys.set(epoch, key);
    added = true;
  }
  if (added) changed();
}

export interface LoadedVerifiedKeys {
  state: VerifiedKeyState;
  held: number[];
}

const newest = (epochs: readonly number[]) => (epochs.length ? Math.max(...epochs) : 0);
const byEpoch = <T>(m: ReadonlyMap<number, T>) => [...m].sort((a, b) => a[0] - b[0]);

export async function loadVerifiedKeys(fetcher: Fetcher, params: OwnKeys): Promise<LoadedVerifiedKeys> {
  fetcher = boundToSession(fetcher);
  const mine = generation;
  const state = await getVerifiedKeys(fetcher, params.initiativeId);
  const opened = new Map<number, CryptoKey>();
  for (const grant of state.grants) {
    try {
      opened.set(grant.epoch, await openOwnRoomKey(grant.sealedKey, params.privateKey, params.publicKey, params.initiativeId, grant.epoch, 'verified'));
    } catch {
    }
  }
  hold(params, opened, mine);
  const heldEpochs = [...(heldVerifiedKeys(params.initiativeId, params.subjectId)?.keys() ?? [])].sort((a, b) => a - b);
  return { state, held: heldEpochs };
}

async function lockAll(params: OwnKeys, keys: ReadonlyMap<number, CryptoKey>) {
  const copies: Array<{ epoch: number; sealedKey: string }> = [];
  for (const [epoch, key] of byEpoch(keys)) {
    copies.push({ epoch, sealedKey: await lockOwnRoomKey(key, params.privateKey, params.publicKey, params.initiativeId, epoch, 'verified') });
  }
  return copies;
}

export async function keepCopies(fetcher: Fetcher, params: OwnKeys, trusted: ReadonlyMap<number, CryptoKey>): Promise<void> {
  fetcher = boundToSession(fetcher);
  const mine = generation;
  await storeOwnVerifiedKeyCopies(fetcher, params.initiativeId, await lockAll(params, trusted));
  hold(params, trusted, mine);
}

export async function makeFirstVerifiedKey(fetcher: Fetcher, params: OwnKeys): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  const mine = generation;
  if ((heldVerifiedKeys(params.initiativeId, params.subjectId)?.size ?? 0) > 0) return false;
  const key = await newRoomKey();
  try {
    await createFirstVerifiedKey(fetcher, params.initiativeId, await lockOwnRoomKey(key, params.privateKey, params.publicKey, params.initiativeId, 1, 'verified'));
  } catch {
    return false;
  }
  hold(params, new Map([[1, key]]), mine);
  return true;
}

export function holdsNewestLive(loaded: LoadedVerifiedKeys): boolean {
  const live = loaded.state.liveEpochs;
  return live.length > 0 && loaded.held.includes(newest(live));
}

export async function renewVerifiedKey(fetcher: Fetcher, params: OwnKeys, loaded: LoadedVerifiedKeys): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  if (!loaded.state.lead || !loaded.state.renewDue || !holdsNewestLive(loaded)) return false;
  const mine = generation;
  const epoch = Math.max(newest(loaded.state.epochs), newest(loaded.held)) + 1;
  const key = await newRoomKey();
  const copies = await copiesForAdvanceRequests(fetcher, params, key, epoch);
  try {
    await createNextVerifiedKey(fetcher, params.initiativeId, {
      epoch,
      sealedKey: await lockOwnRoomKey(key, params.privateKey, params.publicKey, params.initiativeId, epoch, 'verified'),
      ...(copies.length > 0 ? { copies } : {}),
    });
  } catch {
    return false;
  }
  hold(params, new Map([[epoch, key]]), mine);
  return true;
}

async function copiesForAdvanceRequests(fetcher: Fetcher, params: OwnKeys, key: CryptoKey, epoch: number): Promise<Array<{ handle: string; sealedKey: string }>> {
  let listed: Awaited<ReturnType<typeof getVerifiedKeyAdvanceRequests>>;
  try {
    listed = await getVerifiedKeyAdvanceRequests(fetcher, params.initiativeId);
  } catch {
    return [];
  }
  const copies: Array<{ handle: string; sealedKey: string }> = [];
  const room = heldRoomKeys(params.initiativeId, params.subjectId);
  const roomEpoch = room && room.size > 0 ? newest([...room.keys()]) : null;
  for (const ask of listed.leadRequests ?? []) {
    if (roomEpoch === null || ask.roomEpoch !== roomEpoch) continue;
    const roomKey = room!.get(roomEpoch)!;
    if (!(await checkLeadRequestProof(roomKey, params.initiativeId, roomEpoch, ask.publicKey, ask.proof))) continue;
    copies.push({ handle: ask.handle, sealedKey: await handOverRoomKey(key, ask.publicKey, params.initiativeId, epoch, await leadTagKey(roomKey, params.initiativeId, roomEpoch), 'verified') });
  }
  const own = heldVerifiedKeys(params.initiativeId, params.subjectId);
  for (const ask of listed.requests ?? []) {
    const under = own?.get(ask.proofEpoch);
    if (!under || !(await checkRoomRequestProof(under, params.initiativeId, ask.proofEpoch, ask.publicKey, ask.proof, 'verified'))) continue;
    copies.push({ handle: ask.handle, sealedKey: await handOverRoomKey(key, ask.publicKey, params.initiativeId, epoch, await renewalTagKey(under, params.initiativeId, ask.proofEpoch, 'verified'), 'verified') });
  }
  return copies;
}

export async function askNextVerifiedKeyInAdvance(fetcher: Fetcher, params: OwnKeys, loaded: LoadedVerifiedKeys): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  if (!('advanceRequest' in loaded.state)) return false;
  const keys = heldVerifiedKeys(params.initiativeId, params.subjectId);
  const live = loaded.state.liveEpochs;
  if (!keys || keys.size === 0 || live.length === 0 || !live.every((e) => keys.has(e))) return false;
  const asked = loaded.state.advanceRequest ?? null;
  if (loaded.state.lead) {
    const room = heldRoomKeys(params.initiativeId, params.subjectId);
    if (!room || room.size === 0) return false;
    const roomEpoch = newest([...room.keys()]);
    if (asked && 'roomEpoch' in asked && asked.roomEpoch >= roomEpoch) return false;
    await askForNextVerifiedKeyInAdvance(fetcher, params.initiativeId, {
      roomEpoch,
      proof: await leadRequestProof(room.get(roomEpoch)!, params.initiativeId, roomEpoch, params.publicKey),
    });
    return true;
  }
  const proofEpoch = newest([...keys.keys()]);
  if (asked && 'proofEpoch' in asked && asked.proofEpoch >= proofEpoch) return false;
  await askForNextVerifiedKeyInAdvance(fetcher, params.initiativeId, {
    proofEpoch,
    proof: await roomRequestProof(keys.get(proofEpoch)!, params.initiativeId, proofEpoch, params.publicKey, 'verified'),
  });
  return true;
}

export async function startFreshVerifiedKey(fetcher: Fetcher, params: OwnKeys, loaded: LoadedVerifiedKeys): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  if (!loaded.state.lead || !loaded.state.canRestart) return false;
  if (loaded.held.length > 0) return false;
  const mine = generation;
  const epoch = newest(loaded.state.epochs) + 1;
  const key = await newRoomKey();
  try {
    await restartVerifiedKeyRequest(fetcher, params.initiativeId, { epoch, sealedKey: await lockOwnRoomKey(key, params.privateKey, params.publicKey, params.initiativeId, epoch, 'verified') });
  } catch {
    return false;
  }
  hold(params, new Map([[epoch, key]]), mine);
  return true;
}

export async function askAsTeam(fetcher: Fetcher, params: OwnKeys, loaded: LoadedVerifiedKeys): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  if (!loaded.state.lead || holdsNewestLive(loaded) || loaded.state.epochs.length === 0) return false;
  const room = heldRoomKeys(params.initiativeId, params.subjectId);
  if (!room || room.size === 0) return false;
  const roomEpoch = newest([...room.keys()]);
  if (loaded.state.leadRequest?.roomEpoch === roomEpoch) return false;
  await askForVerifiedKeyAsLead(fetcher, params.initiativeId, {
    roomEpoch,
    proof: await leadRequestProof(room.get(roomEpoch)!, params.initiativeId, roomEpoch, params.publicKey),
  });
  return true;
}

export async function keepLeadCopies(fetcher: Fetcher, params: OwnKeys, handOvers: VerifiedKeyState['handOvers']): Promise<number> {
  fetcher = boundToSession(fetcher);
  const own = heldVerifiedKeys(params.initiativeId, params.subjectId) ?? new Map<number, CryptoKey>();
  const room = heldRoomKeys(params.initiativeId, params.subjectId);
  if (!room || room.size === 0) return 0;
  const roomEpoch = Math.max(...room.keys());
  const tagKeys = [await leadTagKey(room.get(roomEpoch)!, params.initiativeId, roomEpoch)];
  const opened = new Map<number, CryptoKey>();
  for (const handOver of handOvers) {
    if (own.has(handOver.epoch)) continue;
    try {
      opened.set(handOver.epoch, await openRoomHandOver(handOver.sealedKey, params.privateKey, params.publicKey, params.initiativeId, handOver.epoch, tagKeys, 'verified'));
    } catch {
    }
  }
  if (opened.size > 0) await keepCopies(fetcher, params, opened);
  return opened.size;
}

export async function leaveForMember(
  fetcher: Fetcher,
  params: OwnKeys,
  handle: string,
  receiverPublicKey: string,
): Promise<ReadonlyMap<number, CryptoKey>> {
  fetcher = boundToSession(fetcher);
  const keys = new Map(heldVerifiedKeys(params.initiativeId, params.subjectId) ?? []);
  const groupKeys = heldGroupKeys(params.initiativeId, params.subjectId);
  if (keys.size === 0 || !groupKeys || groupKeys.size === 0) throw new Error('no Verified chat key to hand over');
  const groupEpoch = newest([...groupKeys.keys()]);
  const tagKey = await roomTagKey(groupKeys.get(groupEpoch)!, params.initiativeId, groupEpoch, 'verified');
  const copies: Array<{ epoch: number; sealedKey: string }> = [];
  for (const [epoch, key] of byEpoch(keys)) {
    copies.push({ epoch, sealedKey: await handOverRoomKey(key, receiverPublicKey, params.initiativeId, epoch, tagKey, 'verified') });
  }
  await leaveVerifiedKeyCopies(fetcher, params.initiativeId, handle, copies);
  return keys;
}

export async function memberCandidates(handOvers: VerifiedKeyState['handOvers'], params: OwnKeys): Promise<Map<number, CryptoKey>> {
  const groupKeys = heldGroupKeys(params.initiativeId, params.subjectId);
  const out = new Map<number, CryptoKey>();
  if (!groupKeys || groupKeys.size === 0) return out;
  const tagKeys = await Promise.all([...groupKeys].map(([epoch, key]) => roomTagKey(key, params.initiativeId, epoch, 'verified')));
  for (const handOver of handOvers) {
    try {
      out.set(handOver.epoch, await openRoomHandOver(handOver.sealedKey, params.privateKey, params.publicKey, params.initiativeId, handOver.epoch, tagKeys, 'verified'));
    } catch {
    }
  }
  return out;
}

export async function keepRenewedCopies(fetcher: Fetcher, params: OwnKeys, handOvers: VerifiedKeyState['handOvers']): Promise<number> {
  fetcher = boundToSession(fetcher);
  const keys = heldVerifiedKeys(params.initiativeId, params.subjectId);
  if (!keys || keys.size === 0) return 0;
  const newestHeld = Math.max(...keys.keys());
  const tagKeys = [await renewalTagKey(keys.get(newestHeld)!, params.initiativeId, newestHeld, 'verified')];
  const opened = new Map<number, CryptoKey>();
  for (const handOver of handOvers) {
    if (keys.has(handOver.epoch)) continue;
    try {
      opened.set(handOver.epoch, await openRoomHandOver(handOver.sealedKey, params.privateKey, params.publicKey, params.initiativeId, handOver.epoch, tagKeys, 'verified'));
    } catch {
    }
  }
  if (opened.size > 0) await keepCopies(fetcher, params, opened);
  return opened.size;
}

export async function askForNewerVerifiedKeys(fetcher: Fetcher, params: OwnKeys, loaded: LoadedVerifiedKeys): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  const keys = heldVerifiedKeys(params.initiativeId, params.subjectId);
  const missing = loaded.state.liveEpochs.filter((e) => !loaded.held.includes(e));
  if (loaded.state.lead || !keys || keys.size === 0 || missing.length === 0 || loaded.state.request) return false;
  const proofEpoch = newest([...keys.keys()]);
  await askForVerifiedKeys(fetcher, params.initiativeId, {
    proofEpoch,
    proof: await roomRequestProof(keys.get(proofEpoch)!, params.initiativeId, proofEpoch, params.publicKey, 'verified'),
  });
  return true;
}

export async function answerVerifiedKeyRequests(fetcher: Fetcher, params: OwnKeys): Promise<number> {
  fetcher = boundToSession(fetcher);
  const keys = heldVerifiedKeys(params.initiativeId, params.subjectId);
  if (!keys || keys.size === 0) return 0;
  const { requests, leadRequests = [] } = await getVerifiedKeyRequests(fetcher, params.initiativeId);
  let answered = 0;
  const room = heldRoomKeys(params.initiativeId, params.subjectId);
  const roomEpoch = room && room.size > 0 ? newest([...room.keys()]) : null;
  for (const ask of leadRequests) {
    if (roomEpoch === null || ask.roomEpoch !== roomEpoch) continue;
    const roomKey = room!.get(roomEpoch)!;
    if (!(await checkLeadRequestProof(roomKey, params.initiativeId, roomEpoch, ask.publicKey, ask.proof))) continue;
    const tagKey = await leadTagKey(roomKey, params.initiativeId, roomEpoch);
    const copies: Array<{ epoch: number; sealedKey: string }> = [];
    for (const [epoch, key] of byEpoch(keys)) {
      copies.push({ epoch, sealedKey: await handOverRoomKey(key, ask.publicKey, params.initiativeId, epoch, tagKey, 'verified') });
    }
    try {
      await leaveVerifiedKeyCopies(fetcher, params.initiativeId, ask.handle, copies);
      answered += 1;
    } catch {
    }
  }
  for (const ask of requests) {
    const under = keys.get(ask.proofEpoch);
    if (!under || !(await checkRoomRequestProof(under, params.initiativeId, ask.proofEpoch, ask.publicKey, ask.proof, 'verified'))) continue;
    const tagKey = await renewalTagKey(under, params.initiativeId, ask.proofEpoch, 'verified');
    const copies: Array<{ epoch: number; sealedKey: string }> = [];
    for (const [epoch, key] of byEpoch(keys).filter(([e]) => e > ask.proofEpoch)) {
      copies.push({ epoch, sealedKey: await handOverRoomKey(key, ask.publicKey, params.initiativeId, epoch, tagKey, 'verified') });
    }
    if (copies.length === 0) continue;
    try {
      await leaveVerifiedKeyCopies(fetcher, params.initiativeId, ask.handle, copies);
      answered += 1;
    } catch {
    }
  }
  return answered;
}
