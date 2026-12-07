import { boundToSession, onSessionEnd } from './sessionEnd';
import type { Fetcher } from '../api/client';
import {
  askForNextRoomKeyInAdvance,
  askForRoomKeys,
  createFirstRoomKey,
  createNextRoomKey,
  getRoomKeyAdvanceRequests,
  getRoomKeyPublicKey,
  getRoomKeyRequests,
  getRoomKeys,
  leaveRoomKeyCopies,
  restartRoomKeyRequest,
  storeOwnRoomKeyCopies,
  type RoomKeyState,
} from '../api/roomKeys';
import { heldGroupKeys, heldSession, subscribeGroupKeys } from './groupKeyStore';
import {
  checkRoomRequestProof,
  handOverRoomKey,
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
export function subscribeRoomKeys(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function changed(): void {
  for (const listener of listeners) listener();
}

export function heldRoomKeys(initiativeId: string, subjectId: string): ReadonlyMap<number, CryptoKey> | null {
  return held && held.initiativeId === initiativeId && held.subjectId === subjectId ? held.keys : null;
}

export function forgetRoomKeys(): void {
  generation += 1;
  if (held) {
    held = null;
    changed();
  }
}
onSessionEnd(forgetRoomKeys);

subscribeGroupKeys(() => {
  const session = heldSession();
  if (held && (!session || session.initiativeId !== held.initiativeId || session.subjectId !== held.subjectId)) forgetRoomKeys();
});

export interface LeadKeys {
  initiativeId: string;
  subjectId: string;
  privateKey: CryptoKey;
  publicKey: string;
}

function hold(params: LeadKeys, keys: ReadonlyMap<number, CryptoKey>, mine: number): void {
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

export interface LoadedRoomKeys {
  state: RoomKeyState;
  held: number[];
  holdsLive: boolean;
}

export async function loadRoomKeys(fetcher: Fetcher, params: LeadKeys): Promise<LoadedRoomKeys> {
  fetcher = boundToSession(fetcher);
  const mine = generation;
  const state = await getRoomKeys(fetcher, params.initiativeId);
  const opened = new Map<number, CryptoKey>();
  for (const grant of state.grants) {
    try {
      opened.set(grant.epoch, await openOwnRoomKey(grant.sealedKey, params.privateKey, params.publicKey, params.initiativeId, grant.epoch));
    } catch {
    }
  }
  hold(params, opened, mine);
  const heldEpochs = [...(heldRoomKeys(params.initiativeId, params.subjectId)?.keys() ?? [])].sort((a, b) => a - b);
  return { state, held: heldEpochs, holdsLive: heldEpochs.some((e) => state.liveEpochs.includes(e)) };
}

export async function makeFirstRoomKey(fetcher: Fetcher, params: LeadKeys): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  const mine = generation;
  if ((heldRoomKeys(params.initiativeId, params.subjectId)?.size ?? 0) > 0) return false;
  const key = await newRoomKey();
  const sealedKey = await lockOwnRoomKey(key, params.privateKey, params.publicKey, params.initiativeId, 1);
  try {
    await createFirstRoomKey(fetcher, params.initiativeId, sealedKey);
  } catch {
    return false;
  }
  hold(params, new Map([[1, key]]), mine);
  return true;
}

async function newestTagKey(initiativeId: string, subjectId: string): Promise<CryptoKey | null> {
  const groupKeys = heldGroupKeys(initiativeId, subjectId);
  if (!groupKeys || groupKeys.size === 0) return null;
  const newest = Math.max(...groupKeys.keys());
  return roomTagKey(groupKeys.get(newest)!, initiativeId, newest);
}

async function everyTagKey(initiativeId: string, subjectId: string): Promise<CryptoKey[]> {
  const groupKeys = heldGroupKeys(initiativeId, subjectId);
  if (!groupKeys) return [];
  return Promise.all([...groupKeys].map(([epoch, key]) => roomTagKey(key, initiativeId, epoch)));
}

export async function findReceiver(fetcher: Fetcher, initiativeId: string, handle: string): Promise<string> {
  fetcher = boundToSession(fetcher);
  return (await getRoomKeyPublicKey(fetcher, initiativeId, handle)).publicKey;
}

export async function leaveCopies(
  fetcher: Fetcher,
  params: LeadKeys,
  handle: string,
  receiverPublicKey: string,
): Promise<ReadonlyMap<number, CryptoKey>> {
  fetcher = boundToSession(fetcher);
  const keys = new Map(heldRoomKeys(params.initiativeId, params.subjectId) ?? []);
  const tagKey = await newestTagKey(params.initiativeId, params.subjectId);
  if (keys.size === 0 || !tagKey) throw new Error('no room key to hand over');
  const copies: Array<{ epoch: number; sealedKey: string }> = [];
  for (const [epoch, key] of [...keys].sort((a, b) => a[0] - b[0])) {
    copies.push({ epoch, sealedKey: await handOverRoomKey(key, receiverPublicKey, params.initiativeId, epoch, tagKey) });
  }
  await leaveRoomKeyCopies(fetcher, params.initiativeId, handle, copies);
  return keys;
}

export async function candidateCopies(handOvers: RoomKeyState['handOvers'], params: LeadKeys): Promise<Map<number, CryptoKey>> {
  const tagKeys = await everyTagKey(params.initiativeId, params.subjectId);
  const out = new Map<number, CryptoKey>();
  if (tagKeys.length === 0) return out;
  for (const handOver of handOvers) {
    try {
      out.set(handOver.epoch, await openRoomHandOver(handOver.sealedKey, params.privateKey, params.publicKey, params.initiativeId, handOver.epoch, tagKeys));
    } catch {
    }
  }
  return out;
}

const newest = (epochs: readonly number[]) => (epochs.length ? Math.max(...epochs) : 0);

export function holdsNewestLive(loaded: LoadedRoomKeys): boolean {
  const live = loaded.state.liveEpochs;
  return live.length > 0 && loaded.held.includes(newest(live));
}

export async function renewRoomKey(fetcher: Fetcher, params: LeadKeys, loaded: LoadedRoomKeys): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  if (!loaded.state.renewDue || !holdsNewestLive(loaded)) return false;
  const mine = generation;
  const epoch = Math.max(newest(loaded.state.epochs), newest(loaded.held)) + 1;
  const key = await newRoomKey();
  const copies = await copiesForAdvanceRequests(fetcher, params, key, epoch);
  try {
    await createNextRoomKey(fetcher, params.initiativeId, {
      epoch,
      sealedKey: await lockOwnRoomKey(key, params.privateKey, params.publicKey, params.initiativeId, epoch),
      ...(copies.length > 0 ? { copies } : {}),
    });
  } catch {
    return false;
  }
  hold(params, new Map([[epoch, key]]), mine);
  return true;
}

async function copiesForAdvanceRequests(fetcher: Fetcher, params: LeadKeys, key: CryptoKey, epoch: number): Promise<Array<{ handle: string; sealedKey: string }>> {
  const keys = heldRoomKeys(params.initiativeId, params.subjectId);
  if (!keys) return [];
  let requests: Array<{ handle: string; publicKey: string; proofEpoch: number; proof: string }>;
  try {
    requests = (await getRoomKeyAdvanceRequests(fetcher, params.initiativeId)).requests;
  } catch {
    return [];
  }
  const copies: Array<{ handle: string; sealedKey: string }> = [];
  for (const ask of requests) {
    const under = keys.get(ask.proofEpoch);
    if (!under || !(await checkRoomRequestProof(under, params.initiativeId, ask.proofEpoch, ask.publicKey, ask.proof))) continue;
    const tagKey = await renewalTagKey(under, params.initiativeId, ask.proofEpoch);
    copies.push({ handle: ask.handle, sealedKey: await handOverRoomKey(key, ask.publicKey, params.initiativeId, epoch, tagKey) });
  }
  return copies;
}

export async function askNextRoomKeyInAdvance(fetcher: Fetcher, params: LeadKeys, loaded: LoadedRoomKeys): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  if (!('advanceRequest' in loaded.state)) return false;
  const keys = heldRoomKeys(params.initiativeId, params.subjectId);
  const live = loaded.state.liveEpochs;
  if (!keys || keys.size === 0 || live.length === 0 || !live.every((e) => keys.has(e))) return false;
  const proofEpoch = newest([...keys.keys()]);
  if ((loaded.state.advanceRequest?.proofEpoch ?? 0) >= proofEpoch) return false;
  await askForNextRoomKeyInAdvance(fetcher, params.initiativeId, {
    proofEpoch,
    proof: await roomRequestProof(keys.get(proofEpoch)!, params.initiativeId, proofEpoch, params.publicKey),
  });
  return true;
}

export async function startFreshRoomKey(fetcher: Fetcher, params: LeadKeys, loaded: LoadedRoomKeys): Promise<void> {
  fetcher = boundToSession(fetcher);
  const mine = generation;
  if (loaded.held.length > 0) return;
  const epoch = newest(loaded.state.epochs) + 1;
  const key = await newRoomKey();
  await restartRoomKeyRequest(fetcher, params.initiativeId, { epoch, sealedKey: await lockOwnRoomKey(key, params.privateKey, params.publicKey, params.initiativeId, epoch) });
  hold(params, new Map([[epoch, key]]), mine);
}

export async function keepRenewedCopies(fetcher: Fetcher, params: LeadKeys, handOvers: RoomKeyState['handOvers']): Promise<number> {
  fetcher = boundToSession(fetcher);
  const keys = heldRoomKeys(params.initiativeId, params.subjectId);
  if (!keys || keys.size === 0) return 0;
  const newestHeld = Math.max(...keys.keys());
  const tagKeys = [await renewalTagKey(keys.get(newestHeld)!, params.initiativeId, newestHeld)];
  const opened = new Map<number, CryptoKey>();
  for (const handOver of handOvers) {
    if (keys.has(handOver.epoch)) continue;
    try {
      opened.set(handOver.epoch, await openRoomHandOver(handOver.sealedKey, params.privateKey, params.publicKey, params.initiativeId, handOver.epoch, tagKeys));
    } catch {
    }
  }
  if (opened.size > 0) await keepCopies(fetcher, params, opened);
  return opened.size;
}

export async function askForNewerRoomKeys(fetcher: Fetcher, params: LeadKeys, loaded: LoadedRoomKeys): Promise<boolean> {
  fetcher = boundToSession(fetcher);
  const keys = heldRoomKeys(params.initiativeId, params.subjectId);
  const missing = loaded.state.liveEpochs.filter((e) => !loaded.held.includes(e));
  if (!keys || keys.size === 0 || missing.length === 0 || loaded.state.request) return false;
  const proofEpoch = newest([...keys.keys()]);
  await askForRoomKeys(fetcher, params.initiativeId, {
    proofEpoch,
    proof: await roomRequestProof(keys.get(proofEpoch)!, params.initiativeId, proofEpoch, params.publicKey),
  });
  return true;
}

export async function answerRoomKeyRequests(fetcher: Fetcher, params: LeadKeys): Promise<number> {
  fetcher = boundToSession(fetcher);
  const keys = heldRoomKeys(params.initiativeId, params.subjectId);
  if (!keys || keys.size === 0) return 0;
  const { requests } = await getRoomKeyRequests(fetcher, params.initiativeId);
  let answered = 0;
  for (const ask of requests) {
    const under = keys.get(ask.proofEpoch);
    if (!under || !(await checkRoomRequestProof(under, params.initiativeId, ask.proofEpoch, ask.publicKey, ask.proof))) continue;
    const tagKey = await renewalTagKey(under, params.initiativeId, ask.proofEpoch);
    const copies: Array<{ epoch: number; sealedKey: string }> = [];
    for (const [epoch, key] of [...keys].filter(([e]) => e > ask.proofEpoch).sort((a, b) => a[0] - b[0])) {
      copies.push({ epoch, sealedKey: await handOverRoomKey(key, ask.publicKey, params.initiativeId, epoch, tagKey) });
    }
    if (copies.length === 0) continue;
    try {
      await leaveRoomKeyCopies(fetcher, params.initiativeId, ask.handle, copies);
      answered += 1;
    } catch {
    }
  }
  return answered;
}

export async function keepCopies(fetcher: Fetcher, params: LeadKeys, confirmed: ReadonlyMap<number, CryptoKey>): Promise<void> {
  fetcher = boundToSession(fetcher);
  const mine = generation;
  const copies: Array<{ epoch: number; sealedKey: string }> = [];
  for (const [epoch, key] of [...confirmed].sort((a, b) => a[0] - b[0])) {
    copies.push({ epoch, sealedKey: await lockOwnRoomKey(key, params.privateKey, params.publicKey, params.initiativeId, epoch) });
  }
  await storeOwnRoomKeyCopies(fetcher, params.initiativeId, copies);
  hold(params, confirmed, mine);
}
