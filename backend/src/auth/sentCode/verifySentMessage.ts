// Checks a message the person sent: a valid DKIM signature by the group's domain (or its Microsoft
// tenant), one From address at that domain that is not shared, no reply or forward marks, a recent signed
// date, and the four words in order. On success it returns only the normalized address.
import {
  MAX_SIGNATURES_TRIED,
  decodeEncodedWords,
  fieldValue,
  fromAddress,
  headerBytesToText,
  parseHeaderBlock,
  parseKeyRecord,
  parseSignature,
  selectSignedFields,
  verifySignature,
  type DkimSignature,
  type HeaderField,
} from './dkim.js';
import { bodyHashMatches, bodyReadings, canonicalizeBody, toCrlf } from './mime.js';
import { isReplyOrForwardSubject, isSharedAddress } from './rules.js';
import { sameMicrosoftTenant, type TenantLookup } from './tenant.js';
import { MAX_FIT_CHANCE, containsWordsInOrder, fitChance, tokenize } from './words.js';
import { normalizeEmail } from '../normalizeEmail.js';

export interface KeyLookupResult {
  txt: string | null;
  cnames: string[];
}

export type KeyLookup = (selector: string, domain: string) => Promise<KeyLookupResult>;

export type SentMessageReason =
  | 'not_a_message'
  | 'wrong_sender'
  | 'shared_address'
  | 'reply_or_forward'
  | 'words_missing'
  | 'too_many_list_words'
  | 'not_confirmed';

export type SentMessageResult = { ok: true; address: string } | { ok: false; reason: SentMessageReason };

const textOf = (field: HeaderField) => decodeEncodedWords(headerBytesToText(fieldValue(field)));

// Once a signature verifies, the sender, subject and date are read only from the header fields it covers.
export async function verifySentMessage(params: {
  headerText: string;
  body: Buffer | null;
  expectedDomain: string;
  words: readonly string[];
  lookupKey: KeyLookup;
  lookupTenant: TenantLookup;
  issuedAtSeconds: number | null;
  draws?: readonly number[];
  nowSeconds?: number;
}): Promise<SentMessageResult> {
  if (/[Ā-￿]/.test(params.headerText)) return { ok: false, reason: 'not_a_message' };
  const fields = parseHeaderBlock(params.headerText);
  if (!fields) return { ok: false, reason: 'not_a_message' };
  const expected = params.expectedDomain.toLowerCase();
  const fitsTooMuch = (tokens: string[]) => fitChance(tokens, params.words, params.draws ?? []) > MAX_FIT_CHANCE;

  const lastFrom = [...fields].reverse().find((f) => f.lowerName === 'from');
  if (!lastFrom) return { ok: false, reason: 'not_a_message' };
  const claimed = fromAddress(textOf(lastFrom));
  if (!claimed) return { ok: false, reason: 'not_confirmed' };
  if (claimed.slice(claimed.lastIndexOf('@') + 1) !== expected) return { ok: false, reason: 'wrong_sender' };
  if (isSharedAddress(normalizeEmail(claimed))) return { ok: false, reason: 'shared_address' };

  const nowSeconds = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const candidates = fields
    .filter((f) => f.lowerName === 'dkim-signature')
    .map((f) => parseSignature(f, nowSeconds))
    .filter((s): s is DkimSignature => s !== null && (s.domain === expected || s.domain.endsWith('.onmicrosoft.com')))
    .slice(0, MAX_SIGNATURES_TRIED);

  let genuine: 'reply_or_forward' | 'words_missing' | null = null;
  for (const sig of candidates) {
    if (sig.domain !== expected && !(await sameMicrosoftTenant(sig.domain, expected, params.lookupTenant))) continue;
    let txt: string | null;
    try {
      txt = (await params.lookupKey(sig.selector, sig.domain)).txt;
    } catch {
      continue;
    }
    if (!txt) continue;
    const record = parseKeyRecord(txt);
    if (!record.ok || !verifySignature(fields, sig, record.key)) continue;

    const signed = selectSignedFields(fields, sig.signedHeaders);
    const froms = signed.filter((f) => f.lowerName === 'from');
    const subjects = signed.filter((f) => f.lowerName === 'subject');
    if (froms.length !== 1 || subjects.length !== 1) continue;
    const address = fromAddress(textOf(froms[0]!));
    if (!address || address.slice(address.lastIndexOf('@') + 1) !== expected) continue;
    const normalized = normalizeEmail(address);
    if (isSharedAddress(normalized)) return { ok: false, reason: 'shared_address' };

    const subject = textOf(subjects[0]!);
    const signedReplyMark = signed.some(
      (f) =>
        ((f.lowerName === 'in-reply-to' || f.lowerName === 'references') && fieldValue(f).trim() !== '') ||
        (f.lowerName === 'auto-submitted' && fieldValue(f).trim().toLowerCase() !== 'no'),
    );
    if (isReplyOrForwardSubject(subject) || signedReplyMark) {
      genuine = 'reply_or_forward';
      continue;
    }

    if (!isFresh(signed, sig, params.issuedAtSeconds, nowSeconds)) continue;

    const subjectTokens = tokenize(subject);
    if (containsWordsInOrder(subjectTokens, params.words)) {
      if (fitsTooMuch(subjectTokens)) return { ok: false, reason: 'too_many_list_words' };
      return { ok: true, address: normalized };
    }

    if (params.body) {
      const body = toCrlf(params.body);
      if (!bodyHashMatches(body, sig.bodyCanon, sig.bodyHash, sig.bodyLength)) continue;
      const searched = sig.bodyLength === null ? body : canonicalizeBody(body, sig.bodyCanon).subarray(0, sig.bodyLength);
      const contentType = lastValue(signed, fields, 'content-type');
      const transfer = lastValue(signed, fields, 'content-transfer-encoding');
      const declaredSigned =
        signed.some((f) => f.lowerName === 'content-type') &&
        (signed.some((f) => f.lowerName === 'content-transfer-encoding') ||
          !fields.some((f) => f.lowerName === 'content-transfer-encoding'));
      const readings = bodyReadings(searched, contentType, transfer, declaredSigned);
      const found = (bodyTokens: string[]) =>
        containsWordsInOrder([...subjectTokens, ...bodyTokens], params.words) ||
        containsWordsInOrder([...bodyTokens, ...subjectTokens], params.words);
      const own = tokenize(readings[0]!.own);
      const quotedSomewhere = readings.some((r) => !found(tokenize(r.own)) && found(tokenize(r.all)));
      if (found(own) && !quotedSomewhere) {
        if (fitsTooMuch([...subjectTokens, ...own])) return { ok: false, reason: 'too_many_list_words' };
        return { ok: true, address: normalized };
      }
    }
    genuine = genuine ?? 'words_missing';
  }
  return { ok: false, reason: genuine ?? 'not_confirmed' };
}

const FRESH_SKEW_SECONDS = 10 * 60;

// The signed Date, and the signer's own time where given, must fall between ten minutes before the words
// were made and ten minutes from now.
function isFresh(signed: HeaderField[], sig: DkimSignature, issuedAt: number | null, now: number): boolean {
  if (issuedAt === null) return false;
  const earliest = issuedAt - FRESH_SKEW_SECONDS;
  const latest = now + FRESH_SKEW_SECONDS;
  if (sig.signedAt !== null && (sig.signedAt < earliest || sig.signedAt > latest)) return false;
  const dates = signed.filter((f) => f.lowerName === 'date');
  if (dates.length !== 1) return false;
  const ms = Date.parse(textOf(dates[0]!).trim());
  if (!Number.isFinite(ms)) return false;
  const at = Math.floor(ms / 1000);
  return at >= earliest && at <= latest;
}

function lastValue(signed: HeaderField[], all: HeaderField[], name: string): string | undefined {
  const field = signed.find((f) => f.lowerName === name) ?? [...all].reverse().find((f) => f.lowerName === name);
  return field ? headerBytesToText(fieldValue(field)).trim() : undefined;
}
