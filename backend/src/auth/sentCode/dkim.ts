// DKIM signature checking (RFC 6376, RFC 8463) for the send-a-code proof: parses the message headers and
// checks the signature over them against the company's published key.
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';

export interface HeaderField {
  name: string;
  lowerName: string;
  raw: string;
}

export const MAX_HEADER_TEXT = 64 * 1024;
export const MAX_FIELDS = 200;
export const MAX_SIGNATURES_TRIED = 5;

export function parseHeaderBlock(text: string): HeaderField[] | null {
  if (text.length === 0) return null;
  const lines = text.slice(0, MAX_HEADER_TEXT * 4).replace(/\r?\n/g, '\n').split('\n');
  let i = 0;
  if (lines[0] !== undefined && /^From \S/.test(lines[0])) i = 1;
  const fields: HeaderField[] = [];
  let current: string[] | null = null;
  let size = 0;
  for (; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line === '') break;
    size += line.length + 2;
    if (size > MAX_HEADER_TEXT) return null;
    if (line[0] === ' ' || line[0] === '\t') {
      if (!current) return null;
      current.push(line);
      continue;
    }
    if (current) fields.push(toField(current));
    const colon = line.indexOf(':');
    if (colon <= 0 || !/^[\x21-\x39\x3b-\x7e]+[ \t]*$/.test(line.slice(0, colon))) return null;
    current = [line];
    if (fields.length >= MAX_FIELDS) return null;
  }
  if (current) fields.push(toField(current));
  return fields.length > 0 ? fields : null;
}

function toField(lines: string[]): HeaderField {
  const raw = lines.join('\r\n');
  const name = raw.slice(0, raw.indexOf(':')).trimEnd();
  return { name, lowerName: name.toLowerCase(), raw };
}

export function fieldValue(field: HeaderField): string {
  return field.raw.slice(field.raw.indexOf(':') + 1).replace(/\r\n(?=[ \t])/g, '');
}

export function relaxedHeader(field: HeaderField): string {
  const value = fieldValue(field).replace(/[ \t]+/g, ' ').trim();
  return `${field.lowerName}:${value}`;
}

export function simpleHeader(field: HeaderField): string {
  return field.raw;
}

export function parseTags(value: string): Map<string, string> | null {
  const tags = new Map<string, string>();
  for (const part of value.split(';')) {
    if (part.trim() === '') continue;
    const eq = part.indexOf('=');
    if (eq < 0) return null;
    const name = part.slice(0, eq).replace(/[\s]+/g, '');
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name) || tags.has(name)) return null;
    tags.set(name, part.slice(eq + 1).replace(/\r\n/g, '').trim());
  }
  return tags;
}

export type DkimAlgorithm = 'rsa-sha256' | 'ed25519-sha256';

export interface DkimSignature {
  algorithm: DkimAlgorithm;
  headerCanon: 'simple' | 'relaxed';
  bodyCanon: 'simple' | 'relaxed';
  bodyHash: Buffer;
  bodyLength: number | null;
  signedAt: number | null;
  domain: string;
  selector: string;
  signedHeaders: string[];
  signature: Buffer;
  field: HeaderField;
}

const DNS_LABEL = /^(?!-)[a-z0-9_-]{1,63}(?<!-)$/;

export function isDnsName(name: string): boolean {
  if (name.length === 0 || name.length > 253) return false;
  return name.split('.').every((label) => DNS_LABEL.test(label));
}

// Accepts rsa-sha256 and ed25519-sha256 only, refuses an expired signature, and requires From and Subject
// to be signed.
export function parseSignature(field: HeaderField, nowSeconds: number): DkimSignature | null {
  const tags = parseTags(fieldValue(field));
  if (!tags) return null;
  if (tags.get('v') !== '1') return null;
  const a = tags.get('a');
  if (a !== 'rsa-sha256' && a !== 'ed25519-sha256') return null;
  const [c, cBody = 'simple'] = (tags.get('c') ?? 'simple/simple').split('/');
  if ((c !== 'simple' && c !== 'relaxed') || (cBody !== 'simple' && cBody !== 'relaxed')) return null;
  const domain = (tags.get('d') ?? '').toLowerCase();
  const selector = (tags.get('s') ?? '').toLowerCase();
  if (!isDnsName(domain) || !isDnsName(selector)) return null;
  const q = tags.get('q');
  if (q !== undefined && !q.split(':').map((s) => s.trim()).includes('dns/txt')) return null;
  const signedHeaders = (tags.get('h') ?? '').split(':').map((h) => h.trim().toLowerCase()).filter((h) => h !== '');
  if (!signedHeaders.includes('from') || !signedHeaders.includes('subject')) return null;
  const x = tags.get('x');
  if (x !== undefined && (!/^\d+$/.test(x) || Number(x) < nowSeconds)) return null;
  const auid = tags.get('i');
  if (auid !== undefined) {
    const at = auid.lastIndexOf('@');
    const auidDomain = auid.slice(at + 1).toLowerCase();
    if (at < 0 || (auidDomain !== domain && !auidDomain.endsWith(`.${domain}`))) return null;
  }
  const b = (tags.get('b') ?? '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b)) return null;
  const bh = (tags.get('bh') ?? '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(bh)) return null;
  const l = tags.get('l');
  if (l !== undefined && !/^\d{1,15}$/.test(l)) return null;
  const t = tags.get('t');
  if (t !== undefined && !/^\d{1,12}$/.test(t)) return null;
  return {
    signedAt: t === undefined ? null : Number(t),
    algorithm: a,
    headerCanon: c,
    bodyCanon: cBody,
    bodyHash: Buffer.from(bh, 'base64'),
    bodyLength: l === undefined ? null : Number(l),
    domain,
    selector,
    signedHeaders,
    signature: Buffer.from(b, 'base64'),
    field,
  };
}

export function selectSignedFields(fields: HeaderField[], signedHeaders: string[]): HeaderField[] {
  const used = new Set<number>();
  const out: HeaderField[] = [];
  for (const name of signedHeaders) {
    for (let i = fields.length - 1; i >= 0; i -= 1) {
      if (!used.has(i) && fields[i]!.lowerName === name) {
        used.add(i);
        out.push(fields[i]!);
        break;
      }
    }
  }
  return out;
}

export function withEmptySignature(field: HeaderField): HeaderField {
  const colon = field.raw.indexOf(':');
  const head = field.raw.slice(0, colon + 1);
  const parts = field.raw.slice(colon + 1).split(';');
  const emptied = parts.map((part) => {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).replace(/\s+/g, '') !== 'b') return part;
    return part.slice(0, eq + 1);
  });
  return { ...field, raw: head + emptied.join(';') };
}

export function signingInput(fields: HeaderField[], sig: DkimSignature): Buffer {
  const canon = sig.headerCanon === 'relaxed' ? relaxedHeader : simpleHeader;
  const covered = selectSignedFields(fields, sig.signedHeaders).map((f) => `${canon(f)}\r\n`).join('');
  return Buffer.from(covered + canon(withEmptySignature(sig.field)), 'latin1');
}

export interface DkimKey {
  algorithm: DkimAlgorithm;
  publicKey: KeyObject;
}

export type KeyRecordResult = { ok: true; key: DkimKey } | { ok: false; reason: 'revoked' | 'testing' | 'unusable' };

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

// Refuses a revoked key, a key record marked t=y, and an RSA key under 1024 bits.
export function parseKeyRecord(txt: string): KeyRecordResult {
  const tags = parseTags(txt);
  if (!tags) return { ok: false, reason: 'unusable' };
  const v = tags.get('v');
  if (v !== undefined && v !== 'DKIM1') return { ok: false, reason: 'unusable' };
  const flags = (tags.get('t') ?? '').split(':').map((f) => f.trim());
  if (flags.includes('y')) return { ok: false, reason: 'testing' };
  const service = tags.get('s');
  if (service !== undefined && !service.split(':').map((s) => s.trim()).some((s) => s === '*' || s === 'email')) {
    return { ok: false, reason: 'unusable' };
  }
  const hashes = tags.get('h');
  if (hashes !== undefined && !hashes.split(':').map((h) => h.trim()).includes('sha256')) return { ok: false, reason: 'unusable' };
  const p = (tags.get('p') ?? '').replace(/\s+/g, '');
  if (p === '') return { ok: false, reason: 'revoked' };
  const der = Buffer.from(p, 'base64');
  const k = tags.get('k') ?? 'rsa';
  try {
    if (k === 'ed25519') {
      if (der.length !== 32) return { ok: false, reason: 'unusable' };
      const publicKey = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, der]), format: 'der', type: 'spki' });
      return { ok: true, key: { algorithm: 'ed25519-sha256', publicKey } };
    }
    if (k !== 'rsa') return { ok: false, reason: 'unusable' };
    let publicKey: KeyObject;
    try {
      publicKey = createPublicKey({ key: der, format: 'der', type: 'spki' });
    } catch {
      publicKey = createPublicKey({ key: der, format: 'der', type: 'pkcs1' });
    }
    if (publicKey.asymmetricKeyType !== 'rsa' || (publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 1024) {
      return { ok: false, reason: 'unusable' };
    }
    return { ok: true, key: { algorithm: 'rsa-sha256', publicKey } };
  } catch {
    return { ok: false, reason: 'unusable' };
  }
}

export function verifySignature(fields: HeaderField[], sig: DkimSignature, key: DkimKey): boolean {
  if (key.algorithm !== sig.algorithm) return false;
  const data = signingInput(fields, sig);
  try {
    if (sig.algorithm === 'ed25519-sha256') {
      return verify(null, createHash('sha256').update(data).digest(), key.publicKey, sig.signature);
    }
    return verify('sha256', data, key.publicKey, sig.signature);
  } catch {
    return false;
  }
}

// Takes the single mailbox in a From header, lowercased, and refuses several mailboxes or a quoted part
// before the @.
export function fromAddress(value: string): string | null {
  const withoutQuoted = value.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  const withoutComments = withoutQuoted.replace(/\((?:[^()\\]|\\.)*\)/g, '');
  const angle = [...withoutComments.matchAll(/<([^<>]*)>/g)];
  if (angle.length > 1) return null;
  const outside = angle.length === 1 ? withoutComments.replace(/<[^<>]*>/, '') : withoutComments;
  if (outside.includes(',') || outside.includes(';')) return null;
  const addr = (angle.length === 1 ? angle[0]![1]! : withoutComments).trim();
  if (!/^[^\s@<>()",;:\\]+@[A-Za-z0-9.-]+$/.test(addr)) return null;
  return addr.toLowerCase();
}

export function headerBytesToText(value: string): string {
  if (!/[\x80-\xff]/.test(value)) return value;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(value, 'latin1'));
  } catch {
    return value;
  }
}

export function decodeEncodedWords(value: string): string {
  return value
    .replace(/(=\?[^?]+\?[BbQq]\?[^?]*\?=)\s+(?==\?)/g, '$1')
    .replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (whole, charset: string, enc: string, text: string) => {
      const cs = charset.toLowerCase().split('*')[0];
      const encoding = cs === 'utf-8' || cs === 'us-ascii' ? 'utf8' : cs === 'iso-8859-1' ? 'latin1' : null;
      if (!encoding) return whole;
      const bytes =
        enc.toUpperCase() === 'B'
          ? Buffer.from(text, 'base64')
          : Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1');
      return bytes.toString(encoding);
    });
}

export function normalizeSentCode(value: string): string {
  return value.replace(/[\s-]+/g, '').toUpperCase();
}
