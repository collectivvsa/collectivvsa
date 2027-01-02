// The team key, for each member's conversation with the organizing team. Per epoch: an ECDH P-256 pair
// that members' apps seal to, and an ECDSA P-256 pair that signs the next epoch. Its private halves are
// kept sealed under the room key.
import { b64urlDecode, b64urlEncode, randomBytes, utf8 } from './bytes';
import { exportPublicKey, importPublicKey } from './e2ee';
import { openText, sealText, sealTextDisclosingKey, type TextContext } from './postText';
import { meetingPlaceBinding } from './postBinding';
import { holdSecondHalf, makeSecondHalf, openSecondHalf, openWithBoth, sealSecondHalf, sealToBoth, secondHalfFor, secondHalfVouched, type SecondHalfPublic } from './secondHalf';

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;

export const TEAM_SEALED_TEXT =
  '^(t1\\.[1-9][0-9]{0,8}\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22,}(\\.[A-Za-z0-9_-]{80,200}\\.[A-Za-z0-9_-]{40,120}){2}|t2\\.[1-9][0-9]{0,8}\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22,}(\\.[A-Za-z0-9_-]{80,200}\\.[A-Za-z0-9_-]{1451}\\.[A-Za-z0-9_-]{40,120}){2})$';

export interface TeamKeyPair {
  ecdh: CryptoKeyPair;
  ecdsa: CryptoKeyPair;
}
export interface TeamPrivate {
  ecdhPrivate: CryptoKey;
  signPrivate: CryptoKey;
}

export async function newTeamKeyPair(): Promise<TeamKeyPair> {
  return {
    ecdh: await crypto.subtle.generateKey(ECDH, true, ['deriveBits']),
    ecdsa: await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']),
  };
}

export async function teamPublicHalves(pair: TeamKeyPair): Promise<{ publicKey: string; verifyKey: string }> {
  return { publicKey: await exportPublicKey(pair.ecdh.publicKey), verifyKey: await exportPublicKey(pair.ecdsa.publicKey) };
}

async function stretch(secret: ArrayBuffer | Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, as: 'AES-GCM' | 'HMAC'): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    base,
    as === 'AES-GCM' ? { name: 'AES-GCM', length: 256 } : { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    as === 'AES-GCM' ? ['encrypt', 'decrypt'] : ['sign', 'verify'],
  );
}

async function withRaw<T>(key: CryptoKey, apply: (raw: Uint8Array<ArrayBuffer>) => Promise<T>): Promise<T> {
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  try {
    return await apply(raw);
  } finally {
    raw.fill(0);
  }
}

const privateLabel = (initiativeId: string, epoch: number, roomEpoch: number, halves: { publicKey: string; verifyKey: string }) =>
  utf8(`cva team key private v2|${initiativeId}|${epoch}|${roomEpoch}|${halves.publicKey}|${halves.verifyKey}`);

// Both private halves are sealed with AES-256-GCM under a key from the room key, bound to the public
// halves listed beside them, so only the organizing team's apps open them.
export async function sealTeamPrivate(pair: TeamKeyPair, roomKey: CryptoKey, initiativeId: string, epoch: number, roomEpoch: number): Promise<string> {
  const what = privateLabel(initiativeId, epoch, roomEpoch, await teamPublicHalves(pair));
  const key = await withRaw(roomKey, (raw) => stretch(raw, new Uint8Array(0), what, 'AES-GCM'));
  const e = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.ecdh.privateKey));
  const s = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.ecdsa.privateKey));
  const plain = utf8(JSON.stringify({ e: b64urlEncode(e), s: b64urlEncode(s) }));
  e.fill(0);
  s.fill(0);
  const iv = randomBytes(12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: what }, key, plain));
  plain.fill(0);
  return `r1.${b64urlEncode(iv)}.${b64urlEncode(sealed)}`;
}

export async function openTeamPrivate(
  sealed: string,
  roomKey: CryptoKey,
  initiativeId: string,
  epoch: number,
  roomEpoch: number,
  halves: { publicKey: string; verifyKey: string },
  extractable = false,
): Promise<TeamPrivate> {
  const [version, iv, body, extra] = sealed.split('.');
  if (version !== 'r1' || !iv || !body || extra !== undefined) throw new Error('not a sealed team key');
  const what = privateLabel(initiativeId, epoch, roomEpoch, halves);
  const key = await withRaw(roomKey, (raw) => stretch(raw, new Uint8Array(0), what, 'AES-GCM'));
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv), additionalData: what }, key, b64urlDecode(body)));
  const parsed = JSON.parse(new TextDecoder().decode(plain)) as { e: string; s: string };
  plain.fill(0);
  return {
    ecdhPrivate: await crypto.subtle.importKey('pkcs8', b64urlDecode(parsed.e), ECDH, extractable, ['deriveBits']),
    signPrivate: await crypto.subtle.importKey('pkcs8', b64urlDecode(parsed.s), ECDSA, false, ['sign']),
  };
}

// The team key's second half: made from the opened private half, signed by it, and its bytes sealed with AES-256-GCM
// under a key from the same room key.
const secondHalfLabel = (initiativeId: string, epoch: number, roomEpoch: number) => utf8(`cva team key second half r2|${initiativeId}|${epoch}|${roomEpoch}`);
const secondHalfLock = (roomKey: CryptoKey, initiativeId: string, epoch: number, roomEpoch: number) =>
  withRaw(roomKey, (raw) => stretch(raw, new Uint8Array(0), secondHalfLabel(initiativeId, epoch, roomEpoch), 'AES-GCM'));

export interface TeamSecondHalf extends SecondHalfPublic {
  sealed: string;
}

export async function makeTeamSecondHalf(
  sealedPrivate: string, roomKey: CryptoKey, initiativeId: string, epoch: number, roomEpoch: number, halves: { publicKey: string; verifyKey: string },
): Promise<TeamSecondHalf> {
  const { ecdhPrivate } = await openTeamPrivate(sealedPrivate, roomKey, initiativeId, epoch, roomEpoch, halves, true);
  const { half, bytes } = await makeSecondHalf(ecdhPrivate, halves.publicKey);
  try {
    const sealed = await sealSecondHalf(bytes, await secondHalfLock(roomKey, initiativeId, epoch, roomEpoch), 'organizer-key', halves.publicKey, half.kemPublicKey);
    return { kemPublicKey: half.kemPublicKey, signature: half.signature, sealed: sealed.replace(/^w1/, 'r2') };
  } finally {
    bytes.fill(0);
  }
}

export async function holdTeamSecondHalf(
  second: TeamSecondHalf, ecdhPrivate: CryptoKey, roomKey: CryptoKey, initiativeId: string, epoch: number, roomEpoch: number, publicKey: string,
): Promise<void> {
  if (!second.sealed.startsWith('r2.') || !(await secondHalfVouched(publicKey, second))) throw new Error('not this team key\u2019s second half');
  const named = { ...second, sealed: second.sealed.replace(/^r2/, 'w1') };
  holdSecondHalf(ecdhPrivate, await openSecondHalf(named, await secondHalfLock(roomKey, initiativeId, epoch, roomEpoch), 'organizer-key', publicKey));
}

// An epoch's public halves carry an HMAC tag under a key from the group key, so the server alone cannot
// list a team key of its own.
const halvesData = (initiativeId: string, epoch: number, publicKey: string, verifyKey: string) =>
  utf8(`cva team key v1|${initiativeId}|${epoch}|${publicKey}|${verifyKey}`);

const groupTagKey = (groupKey: CryptoKey, initiativeId: string, groupEpoch: number) =>
  withRaw(groupKey, (raw) => stretch(raw, new Uint8Array(0), utf8(`cva team key group tag v1|${initiativeId}|${groupEpoch}`), 'HMAC'));

export async function teamGroupTag(groupKey: CryptoKey, initiativeId: string, groupEpoch: number, epoch: number, publicKey: string, verifyKey: string): Promise<string> {
  return b64urlEncode(new Uint8Array(await crypto.subtle.sign('HMAC', await groupTagKey(groupKey, initiativeId, groupEpoch), halvesData(initiativeId, epoch, publicKey, verifyKey))));
}

export async function checkTeamGroupTag(
  groupKey: CryptoKey,
  initiativeId: string,
  groupEpoch: number,
  epoch: number,
  publicKey: string,
  verifyKey: string,
  tag: string,
): Promise<boolean> {
  try {
    return await crypto.subtle.verify('HMAC', await groupTagKey(groupKey, initiativeId, groupEpoch), b64urlDecode(tag), halvesData(initiativeId, epoch, publicKey, verifyKey));
  } catch {
    return false;
  }
}

// Each epoch's signing half signs the next epoch's public halves, so a member's app can follow a renewal
// on its own.
export async function signTeamEpoch(previous: TeamPrivate, initiativeId: string, epoch: number, publicKey: string, verifyKey: string): Promise<string> {
  return b64urlEncode(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, previous.signPrivate, halvesData(initiativeId, epoch, publicKey, verifyKey))));
}

const CHECKED_KEPT = 512;
const checked = new Map<string, boolean>();
function rememberCheck(key: string, ok: boolean): boolean {
  checked.delete(key);
  checked.set(key, ok);
  if (checked.size > CHECKED_KEPT) checked.delete(checked.keys().next().value!);
  return ok;
}

export async function checkTeamSignature(previousVerifyKey: string, initiativeId: string, epoch: number, publicKey: string, verifyKey: string, signature: string): Promise<boolean> {
  const memo = JSON.stringify([previousVerifyKey, initiativeId, epoch, publicKey, verifyKey, signature]);
  const known = checked.get(memo);
  if (known !== undefined) return rememberCheck(memo, known);
  try {
    const key = await crypto.subtle.importKey('spki', b64urlDecode(previousVerifyKey), ECDSA, false, ['verify']);
    return rememberCheck(memo, await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64urlDecode(signature), halvesData(initiativeId, epoch, publicKey, verifyKey)));
  } catch {
    return rememberCheck(memo, false);
  }
}

// A member's changed key, confirmed after someone on the organizing team compared words with them, is
// signed with the team key's signing half, so it names the team and not who.
export function keyConfirmedText(initiativeId: string, handle: string, fingerprint: string): string {
  return `cva key confirmed v1|${initiativeId}|${handle}|${fingerprint}`;
}

export async function signKeyConfirmation(team: TeamPrivate, initiativeId: string, handle: string, fingerprint: string): Promise<string> {
  return b64urlEncode(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, team.signPrivate, utf8(keyConfirmedText(initiativeId, handle, fingerprint)))));
}

export async function checkKeyConfirmation(verifyKey: string, initiativeId: string, handle: string, fingerprint: string, signature: string): Promise<boolean> {
  const memo = JSON.stringify(['confirmed', verifyKey, initiativeId, handle, fingerprint, signature]);
  const known = checked.get(memo);
  if (known !== undefined) return rememberCheck(memo, known);
  try {
    const key = await crypto.subtle.importKey('spki', b64urlDecode(verifyKey), ECDSA, false, ['verify']);
    return rememberCheck(memo, await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64urlDecode(signature), utf8(keyConfirmedText(initiativeId, handle, fingerprint))));
  } catch {
    return rememberCheck(memo, false);
  }
}

export interface TeamBinding {
  initiativeId: string;
  thread: string;
  author: string;
  authorKey?: string;
  at?: string;
}
const messageData = (b: TeamBinding, epoch: number) => utf8(JSON.stringify(['cva team message v1', b.initiativeId, b.thread, b.author, epoch]));
const wrapInfo = (who: 'team' | 'member', b: TeamBinding, epoch: number) => utf8(JSON.stringify(['cva team message wrap v1', who, b.initiativeId, b.thread, epoch]));

const bothInfo = (info: Uint8Array<ArrayBuffer>) => utf8(`both|${new TextDecoder().decode(info)}`);
async function wrapToBoth(publicKey: string, second: SecondHalfPublic, raw: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>): Promise<[string, string, string]> {
  const sent = await sealToBoth(raw, publicKey, second, bothInfo(info));
  const iv = b64urlDecode(sent.iv);
  const sealed = b64urlDecode(sent.sealed);
  const both = new Uint8Array(iv.length + sealed.length);
  both.set(iv, 0);
  both.set(sealed, iv.length);
  return [sent.ephemeral, sent.ciphertext, b64urlEncode(both)];
}
async function unwrapWithBoth(privateKey: CryptoKey, ephemeral: string, ciphertext: string, wrapped: string, info: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const both = b64urlDecode(wrapped);
  const raw = await openWithBoth({ ephemeral, ciphertext, iv: b64urlEncode(both.slice(0, 12)), sealed: b64urlEncode(both.slice(12)) }, privateKey, bothInfo(info));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}

async function wrapTo(recipientPublicKey: string, raw: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>): Promise<[string, string]> {
  const ephemeral = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const ephemeralPublic = await exportPublicKey(ephemeral.publicKey);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await importPublicKey(recipientPublicKey) }, ephemeral.privateKey, 256);
  const key = await stretch(shared, b64urlDecode(ephemeralPublic), info, 'AES-GCM');
  const iv = randomBytes(12);
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: info }, key, raw));
  const both = new Uint8Array(iv.length + wrapped.length);
  both.set(iv, 0);
  both.set(wrapped, iv.length);
  return [ephemeralPublic, b64urlEncode(both)];
}

async function unwrapWith(privateKey: CryptoKey, ephemeralPublic: string, wrapped: string, info: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await importPublicKey(ephemeralPublic) }, privateKey, 256);
  const key = await stretch(shared, b64urlDecode(ephemeralPublic), info, 'AES-GCM');
  const both = b64urlDecode(wrapped);
  const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: both.slice(0, 12), additionalData: info }, key, both.slice(12));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}

// The envelope: the text under a random AES-256-GCM key, which is wrapped by ephemeral ECDH to the team's
// public half and to the member's own public key, each with an ML-KEM exchange as well when both have a second half.
async function sealForTeamAndMember(
  text: string,
  data: (epoch: number) => Uint8Array<ArrayBuffer>,
  info: (who: 'team' | 'member', epoch: number) => Uint8Array<ArrayBuffer>,
  team: { epoch: number; publicKey: string },
  memberPublicKey: string,
): Promise<string> {
  const content = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = randomBytes(12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: data(team.epoch) }, content, utf8(text)));
  const [teamSecond, memberSecond] = await Promise.all([secondHalfFor(team.publicKey), secondHalfFor(memberPublicKey)]);
  if (teamSecond && memberSecond) {
    const wraps = await withRaw(content, async (raw) => [
      ...(await wrapToBoth(team.publicKey, teamSecond, raw, info('team', team.epoch))),
      ...(await wrapToBoth(memberPublicKey, memberSecond, raw, info('member', team.epoch))),
    ]);
    return `t2.${team.epoch}.${b64urlEncode(iv)}.${b64urlEncode(sealed)}.${wraps.join('.')}`;
  }
  const [toTeam, toMember] = await withRaw(content, async (raw) => [
    await wrapTo(team.publicKey, raw, info('team', team.epoch)),
    await wrapTo(memberPublicKey, raw, info('member', team.epoch)),
  ]);
  return `t1.${team.epoch}.${b64urlEncode(iv)}.${b64urlEncode(sealed)}.${toTeam[0]}.${toTeam[1]}.${toMember[0]}.${toMember[1]}`;
}

async function openFromTeamOrMember(
  sealed: string,
  data: (epoch: number) => Uint8Array<ArrayBuffer>,
  info: (who: 'team' | 'member', epoch: number) => Uint8Array<ArrayBuffer>,
  privateKey: CryptoKey,
  as: 'team' | 'member',
): Promise<string> {
  if (!new RegExp(TEAM_SEALED_TEXT).test(sealed)) throw new Error('not in the team form');
  const [form, epochText, iv, body, ...wraps] = sealed.split('.');
  const epoch = Number(epochText);
  const mine = form === 't2' ? wraps.slice(as === 'team' ? 0 : 3) : wraps.slice(as === 'team' ? 0 : 2);
  const content = form === 't2'
    ? await unwrapWithBoth(privateKey, mine[0]!, mine[1]!, mine[2]!, info(as, epoch))
    : await unwrapWith(privateKey, mine[0]!, mine[1]!, info(as, epoch));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv!), additionalData: data(epoch) }, content, b64urlDecode(body!));
  return new TextDecoder().decode(plain);
}

export async function sealTeamMessage(
  text: string,
  binding: TeamBinding,
  team: { epoch: number; publicKey: string },
  memberPublicKey: string,
): Promise<string> {
  return sealForTeamAndMember(text, (epoch) => messageData(binding, epoch), (who, epoch) => wrapInfo(who, binding, epoch), team, memberPublicKey);
}

export function teamMessageEpoch(sealed: string): number | null {
  return new RegExp(TEAM_SEALED_TEXT).test(sealed) ? Number(sealed.split('.')[1]) : null;
}

export async function openTeamMessage(sealed: string, binding: TeamBinding, privateKey: CryptoKey, as: 'team' | 'member'): Promise<string> {
  return openFromTeamOrMember(sealed, (epoch) => messageData(binding, epoch), (who, epoch) => wrapInfo(who, binding, epoch), privateKey, as);
}

// Inside the envelope, the words are first sealed with the group key, naming their writer, the writer's
// key and the conversation, so the server cannot make a message or move one.
export const TEAM_WORDS_LOCKED = 'team words locked';
export type TeamWordsPurpose = 'team-message' | 'meeting-details';
const wordsContext = (b: TeamBinding, purpose: TeamWordsPurpose, authorKey: string | null): TextContext => ({
  initiativeId: b.initiativeId,
  purpose,
  channel: 'all',
  binding: {
    author: authorKey === null ? `@${b.author}` : `@${b.author}~${authorKey}`,
    parent: '',
    place: authorKey !== null && purpose === 'meeting-details' ? `${b.thread} ${meetingPlaceBinding(b.at ?? '')}` : b.thread,
  },
});
const KEYED_WORDS = /^k1\.([A-Za-z0-9_-]{22})\.([\s\S]+)$/;

// Sending: the words sealed under the newest group key, then the envelope. Never sealed without the
// writer's key fingerprint, nor a meeting's place without its time.
export async function sealTeamText(
  text: string,
  binding: TeamBinding,
  groupKeys: ReadonlyMap<number, CryptoKey>,
  team: { epoch: number; publicKey: string },
  memberPublicKey: string,
  purpose: TeamWordsPurpose = 'team-message',
): Promise<string> {
  const authorKey = binding.authorKey;
  if (!authorKey || !/^[A-Za-z0-9_-]{22}$/.test(authorKey)) throw new Error('a team message names its writer\u2019s key');
  if (purpose === 'meeting-details' && (!binding.at || Number.isNaN(Date.parse(binding.at)))) throw new Error('a meeting\u2019s place names its time');
  const words = await sealText(groupKeys, wordsContext(binding, purpose, authorKey), text);
  return sealTeamMessage(`k1.${authorKey}.${words}`, binding, team, memberPublicKey);
}

// Re-sealing plain history: the franking key is given this once, so the server can check the tag against
// the plain words it holds before replacing them.
export async function sealTeamTextAsHistory(
  text: string,
  binding: TeamBinding,
  history: string,
  groupKeys: ReadonlyMap<number, CryptoKey>,
  team: { epoch: number; publicKey: string },
  memberPublicKey: string,
  purpose: TeamWordsPurpose = 'team-message',
): Promise<{ envelope: string; inner: string; frankingTag: string; frankingKey: string }> {
  const context = wordsContext(binding, purpose, null);
  const { sealed, frankingTag, frankingKey } = await sealTextDisclosingKey(groupKeys, { ...context, binding: { ...context.binding!, history } }, text);
  return { envelope: await sealTeamMessage(sealed, binding, team, memberPublicKey), inner: sealed, frankingTag, frankingKey };
}

// Opening: the envelope with the team's or the member's private key, then the words with the group key. A
// message written now must name its writer's key, and history must not.
export async function openTeamText(
  sealed: string,
  binding: TeamBinding,
  privateKey: CryptoKey,
  as: 'team' | 'member',
  groupKeys: ReadonlyMap<number, CryptoKey>,
  purpose: TeamWordsPurpose = 'team-message',
  opts: { history?: string; frankingTag?: string } = {},
): Promise<string> {
  return (await openTeamTextWithKey(sealed, binding, privateKey, as, groupKeys, purpose, opts)).text;
}

export async function openTeamTextWithKey(
  sealed: string,
  binding: TeamBinding,
  privateKey: CryptoKey,
  as: 'team' | 'member',
  groupKeys: ReadonlyMap<number, CryptoKey>,
  purpose: TeamWordsPurpose = 'team-message',
  opts: { history?: string; frankingTag?: string } = {},
): Promise<{ text: string; authorKey: string | null }> {
  const content = await openTeamMessage(sealed, binding, privateKey, as);
  const keyed = KEYED_WORDS.exec(content);
  const asHistory = opts.history !== undefined;
  if (asHistory === Boolean(keyed)) throw new Error('the words inside do not open');
  const authorKey = keyed ? keyed[1]! : null;
  const context = wordsContext(binding, purpose, authorKey);
  const words = await openText(
    groupKeys,
    asHistory ? { ...context, binding: { ...context.binding!, history: opts.history } } : context,
    keyed ? keyed[2]! : content,
    opts.frankingTag,
  );
  if (!words.ok) throw new Error(words.reason === 'locked' ? TEAM_WORDS_LOCKED : 'the words inside do not open');
  return { text: words.text, authorKey };
}

// A suggestion on a sealed document uses the same envelope under labels of its own, so it is never taken
// for a team message.
export interface SuggestionEnvelopeBinding {
  initiativeId: string;
  documentNonce: string;
  writer: string;
}
const suggestionData = (b: SuggestionEnvelopeBinding, epoch: number) =>
  utf8(JSON.stringify(['cva document suggestion v1', b.initiativeId, b.documentNonce, b.writer, epoch]));
const suggestionWrapInfo = (who: 'team' | 'member', b: SuggestionEnvelopeBinding, epoch: number) =>
  utf8(JSON.stringify(['cva document suggestion wrap v1', who, b.initiativeId, b.documentNonce, b.writer, epoch]));

export function sealSuggestionEnvelope(
  content: string,
  binding: SuggestionEnvelopeBinding,
  team: { epoch: number; publicKey: string },
  writerPublicKey: string,
): Promise<string> {
  return sealForTeamAndMember(content, (epoch) => suggestionData(binding, epoch), (who, epoch) => suggestionWrapInfo(who, binding, epoch), team, writerPublicKey);
}

export function openSuggestionEnvelope(sealed: string, binding: SuggestionEnvelopeBinding, privateKey: CryptoKey, as: 'team' | 'member'): Promise<string> {
  return openFromTeamOrMember(sealed, (epoch) => suggestionData(binding, epoch), (who, epoch) => suggestionWrapInfo(who, binding, epoch), privateKey, as);
}
