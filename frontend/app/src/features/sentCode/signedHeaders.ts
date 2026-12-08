// Reads a saved email on the device for the send-a-code proof and keeps only what the server checks: the
// header lines the work domain's DKIM signatures cover, and the body only when the words are not in the
// subject.

export const READ_BYTES = 8 * 1024 * 1024;
const MAX_SIGNATURES = 5;
const MAX_HEADER_OUTPUT = 64 * 1024;

interface Field {
  lowerName: string;
  raw: string;
}

export function bytesToBinary(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
}

function headerFields(text: string): Field[] | null {
  const lines = text.replace(/\r?\n/g, '\n').split('\n');
  let i = lines[0] !== undefined && /^From \S/.test(lines[0]) ? 1 : 0;
  const fields: Field[] = [];
  let current: string[] | null = null;
  for (; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line === '') break;
    if (line[0] === ' ' || line[0] === '\t') {
      if (!current) return null;
      current.push(line);
      continue;
    }
    if (current) fields.push(toField(current));
    const colon = line.indexOf(':');
    if (colon <= 0 || !/^[\x21-\x39\x3b-\x7e]+[ \t]*$/.test(line.slice(0, colon))) return null;
    current = [line];
  }
  if (current) fields.push(toField(current));
  return fields.length > 0 ? fields : null;
}

function toField(lines: string[]): Field {
  const raw = lines.join('\r\n');
  return { lowerName: raw.slice(0, raw.indexOf(':')).trim().toLowerCase(), raw };
}

function tag(field: Field, name: string): string {
  const value = field.raw.slice(field.raw.indexOf(':') + 1);
  for (const part of value.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).replace(/\s+/g, '') === name) return part.slice(eq + 1).replace(/\s+/g, '');
  }
  return '';
}

// Lines the receiving mail service adds on delivery (Received, Return-Path, Delivered-To,
// Authentication-Results, ARC and the like) are never sent. A signature that covers one of them is dropped
// instead.
const DELIVERY_LINE = /^(?:received|x-received|return-path|delivered-to|authentication-results|received-spf|arc-[a-z-]+|x-original-to|x-forwarded-to|x-forwarded-for)$/;

const signedNames = (sig: Field) =>
  tag(sig, 'h')
    .split(':')
    .map((h) => h.toLowerCase())
    .filter((h) => h !== '');

// The header lines sent: at most five DKIM signatures by the group's domain or an onmicrosoft.com name,
// and exactly the lines each one covers. With no such signature, only the From line. When the body goes
// too, its last Content-Type and Content-Transfer-Encoding lines go with it.
export function signedHeaderText(messageText: string, domain: string, extra: readonly string[] = []): string | null {
  const fields = headerFields(messageText);
  if (!fields || !fields.some((f) => f.lowerName === 'from')) return null;
  const wanted = domain.toLowerCase();
  const signatures = fields
    .filter((f) => {
      if (f.lowerName !== 'dkim-signature') return false;
      const d = tag(f, 'd').toLowerCase();
      return d === wanted || d.endsWith('.onmicrosoft.com');
    })
    .filter((sig) => !signedNames(sig).some((h) => DELIVERY_LINE.test(h)))
    .slice(0, MAX_SIGNATURES);
  const kept = new Set<Field>(signatures);
  for (const sig of signatures) {
    const used = new Set<Field>();
    for (const name of signedNames(sig)) {
      for (let i = fields.length - 1; i >= 0; i -= 1) {
        const f = fields[i]!;
        if (!used.has(f) && f.lowerName === name) {
          used.add(f);
          kept.add(f);
          break;
        }
      }
    }
  }
  if (signatures.length === 0) {
    const from = [...fields].reverse().find((f) => f.lowerName === 'from');
    if (from) kept.add(from);
  }
  for (const name of extra) {
    const last = [...fields].reverse().find((f) => f.lowerName === name);
    if (last) kept.add(last);
  }
  const text = fields
    .filter((f) => kept.has(f) && !DELIVERY_LINE.test(f.lowerName))
    .map((f) => f.raw)
    .join('\r\n');
  return text.length <= MAX_HEADER_OUTPUT ? text : null;
}

function decodeEncodedWords(value: string): string {
  return value
    .replace(/(=\?[^?]+\?[BbQq]\?[^?]*\?=)\s+(?==\?)/g, '$1')
    .replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (whole, charset: string, enc: string, text: string) => {
      const cs = charset.toLowerCase();
      let bytes: Uint8Array;
      try {
        bytes =
          enc.toUpperCase() === 'B'
            ? Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
            : Uint8Array.from(
                text.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))),
                (c) => c.charCodeAt(0),
              );
        return new TextDecoder(cs === 'us-ascii' ? 'utf-8' : cs).decode(bytes);
      } catch {
        return whole;
      }
    });
}

function headerText(binary: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  } catch {
    return binary;
  }
}

function tokenize(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .split(/\P{L}+/u)
    .filter((t) => t !== '');
}

export function wordsInSubject(messageText: string, words: readonly string[]): boolean {
  const fields = headerFields(messageText);
  const subject = fields ? [...fields].reverse().find((f) => f.lowerName === 'subject') : undefined;
  if (!subject) return false;
  const tokens = tokenize(decodeEncodedWords(headerText(subject.raw.slice(subject.raw.indexOf(':') + 1).replace(/\r\n(?=[ \t])/g, ''))));
  const wanted = words.map((w) => tokenize(w).join(''));
  let next = 0;
  for (const t of tokens) {
    if (t === wanted[next]) next += 1;
    if (next === wanted.length) return true;
  }
  return false;
}

export interface SentMessage {
  headers: string;
  body?: string;
}

// Reads at most the first 8 MB of the file. With all the words in the subject, in order, only header lines
// are sent. Otherwise the body goes too, as base64 of its exact bytes.
export async function prepareSentMessage(file: Blob, domain: string, words: readonly string[]): Promise<SentMessage | null> {
  const binary = bytesToBinary(new Uint8Array(await file.slice(0, READ_BYTES).arrayBuffer()));
  const split = /\r?\n\r?\n/.exec(binary);
  const head = split ? binary.slice(0, split.index) : binary;
  if (wordsInSubject(head, words)) {
    const headers = signedHeaderText(head, domain);
    return headers ? { headers } : null;
  }
  const headers = signedHeaderText(head, domain, ['content-type', 'content-transfer-encoding']);
  if (!headers) return null;
  const body = split ? binary.slice(split.index + split[0].length) : '';
  return { headers, body: btoa(body) };
}

export async function readMessageFile(file: Blob): Promise<string> {
  return file.slice(0, READ_BYTES).text();
}
