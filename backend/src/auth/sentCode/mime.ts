// Reads a message body when the words are in it: checks it against the signature's body hash, decodes it,
// and keeps the person's own text apart from any quoted earlier message.
import { createHash } from 'node:crypto';

export function canonicalizeBody(body: Buffer, canon: 'simple' | 'relaxed'): Buffer {
  let text = body.toString('latin1');
  if (canon === 'relaxed') {
    text = text
      .split('\r\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').replace(/ $/, ''))
      .join('\r\n');
  }
  text = text.replace(/(?:\r\n)*$/, '');
  if (text === '') return Buffer.from(canon === 'simple' ? '\r\n' : '', 'latin1');
  return Buffer.from(`${text}\r\n`, 'latin1');
}

export function bodyHashMatches(body: Buffer, canon: 'simple' | 'relaxed', bh: Buffer, length: number | null): boolean {
  let c = canonicalizeBody(body, canon);
  if (length !== null) {
    if (length > c.length) return false;
    c = c.subarray(0, length);
  }
  const digest = createHash('sha256').update(c).digest();
  return digest.length === bh.length && digest.equals(bh);
}

export function toCrlf(body: Buffer): Buffer {
  return Buffer.from(body.toString('latin1').replace(/\r?\n/g, '\r\n'), 'latin1');
}

interface ContentType {
  type: string;
  params: Map<string, string>;
}

export function parseContentType(value: string | undefined): ContentType {
  const [head, ...rest] = (value ?? 'text/plain').split(';');
  const params = new Map<string, string>();
  for (const p of rest) {
    const eq = p.indexOf('=');
    if (eq < 0) continue;
    params.set(p.slice(0, eq).trim().toLowerCase(), p.slice(eq + 1).trim().replace(/^"(.*)"$/, '$1'));
  }
  return { type: (head ?? 'text/plain').trim().toLowerCase() || 'text/plain', params };
}

function decodeTransfer(raw: Buffer, encoding: string | undefined): Buffer {
  const enc = (encoding ?? '7bit').trim().toLowerCase();
  if (enc === 'base64') return Buffer.from(raw.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (enc === 'quoted-printable') {
    const text = raw
      .toString('latin1')
      .replace(/=\r?\n/g, '')
      .replace(/=([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
    return Buffer.from(text, 'latin1');
  }
  return raw;
}

function decodeCharset(bytes: Buffer, charset: string | undefined): string {
  const cs = (charset ?? 'utf-8').toLowerCase();
  try {
    return new TextDecoder(cs === 'us-ascii' ? 'utf-8' : cs).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function splitHeaders(part: Buffer): { headers: Map<string, string>; body: Buffer } {
  const text = part.toString('latin1');
  const m = /\r?\n\r?\n/.exec(text);
  const headText = m ? text.slice(0, m.index) : text;
  const body = m ? Buffer.from(text.slice(m.index + m[0].length), 'latin1') : Buffer.alloc(0);
  const headers = new Map<string, string>();
  for (const field of headText.replace(/\r?\n(?=[ \t])/g, '').split(/\r?\n/)) {
    const colon = field.indexOf(':');
    if (colon > 0) headers.set(field.slice(0, colon).trim().toLowerCase(), field.slice(colon + 1).trim());
  }
  return { headers, body };
}

interface TextPart {
  html: boolean;
  text: string;
}

const MAX_DEPTH = 5;

function collectParts(body: Buffer, contentType: string | undefined, transfer: string | undefined, out: TextPart[], depth: number): void {
  const ct = parseContentType(contentType);
  if (ct.type.startsWith('multipart/')) {
    const boundary = ct.params.get('boundary');
    if (!boundary || depth >= MAX_DEPTH) return;
    const text = body.toString('latin1');
    const marker = `--${boundary}`;
    const pieces = text.split(new RegExp(`(?:^|\\r?\\n)${marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?[ \\t]*(?:\\r?\\n|$)`));
    for (const piece of pieces.slice(1)) {
      if (piece.trim() === '') continue;
      const part = splitHeaders(Buffer.from(piece, 'latin1'));
      collectParts(part.body, part.headers.get('content-type'), part.headers.get('content-transfer-encoding'), out, depth + 1);
    }
    return;
  }
  if (ct.type !== 'text/plain' && ct.type !== 'text/html') return;
  out.push({ html: ct.type === 'text/html', text: decodeCharset(decodeTransfer(body, transfer), ct.params.get('charset')) });
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

const HTML_QUOTE_START = [
  /<div[^>]*\bid=["']?(?:divRplyFwdMsg|appendonsend|mail-editor-reference-message-container)\b/i,
  /<div[^>]*\bclass=["'][^"']*\b(?:gmail_quote|gmail_attr|moz-cite-prefix|OutlookMessageHeader|yahoo_quoted)\b/i,
  /<blockquote\b/i,
];

const TEXT_QUOTE_LINE = [
  /^-{2,}\s*(?:original message|mensaje original|forwarded message|mensaje reenviado|message d'origine|urspr[üu]ngliche nachricht)\s*-{2,}/i,
  /^_{8,}\s*$/,
  /^(?:on|el|le|am)\s.+(?:wrote|escribi[oó]|a [ée]crit|schrieb)\s*:\s*$/i,
  /^>/,
];
const HEADER_LINE = /^(?:from|de|von|da)\s*:\s*\S/i;
const FOLLOWING_HEADER = /^(?:sent|enviado|date|fecha|to|para|subject|asunto|gesendet|an|betreff|envoy[ée]|objet|à)\s*:/i;

function cutHtmlQuote(html: string): string {
  let end = html.length;
  for (const re of HTML_QUOTE_START) {
    const m = re.exec(html);
    if (m && m.index < end) end = m.index;
  }
  return html.slice(0, end);
}

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] === '#') {
        const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
      }
      return ENTITIES[name.toLowerCase()] ?? whole;
    });
}

function cutTextQuote(text: string): string {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!.trim();
    if (TEXT_QUOTE_LINE.some((re) => re.test(line))) return lines.slice(0, i).join('\n');
    if (HEADER_LINE.test(line) && lines.slice(i + 1, i + 4).some((l) => FOLLOWING_HEADER.test(l.trim()))) {
      return lines.slice(0, i).join('\n');
    }
  }
  return text;
}

export function ownBodyText(body: Buffer, contentType: string | undefined, transfer: string | undefined): string {
  return readBody(body, contentType, transfer).own;
}

export interface BodyReading {
  own: string;
  all: string;
}

function readBody(body: Buffer, contentType: string | undefined, transfer: string | undefined): BodyReading {
  const parts: TextPart[] = [];
  collectParts(body, contentType, transfer, parts, 0);
  const plain = parts.filter((p) => !p.html);
  if (plain.length > 0) {
    return { own: plain.map((p) => cutTextQuote(p.text)).join('\n'), all: plain.map((p) => p.text).join('\n') };
  }
  return {
    own: parts.map((p) => cutTextQuote(htmlToText(cutHtmlQuote(p.text)))).join('\n'),
    all: parts.map((p) => htmlToText(p.text)).join('\n'),
  };
}

const BOUNDARY_LINE = /^--([\x21-\x7e][\x20-\x7e]{0,69})[ \t]*$/;
const LOOKS_HTML = /<(?:html|body|head|div|p|br|span|table|blockquote|font)\b/i;

function sniffMime(body: Buffer, declaredType: string | undefined): { contentType: string; transfer: string | undefined } {
  const raw = body.toString('latin1');
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const m = BOUNDARY_LINE.exec(line);
    if (m && raw.includes(`--${m[1]!.trimEnd()}--`)) return { contentType: `multipart/mixed; boundary="${m[1]!.trimEnd()}"`, transfer: undefined };
  }
  const filled = lines.map((l) => l.trim()).filter((l) => l !== '');
  let transfer: string | undefined;
  if (filled.length > 0 && filled.every((l) => /^[A-Za-z0-9+/]+={0,2}$/.test(l)) && filled.some((l) => l.length >= 40)) transfer = 'base64';
  else if (/=\r?\n|=[0-9A-F]{2}/.test(raw)) transfer = 'quoted-printable';
  const charset = parseContentType(declaredType).params.get('charset');
  const decoded = decodeTransfer(body, transfer).toString('latin1');
  const type = LOOKS_HTML.test(decoded) ? 'text/html' : 'text/plain';
  return { contentType: charset ? `${type}; charset="${charset}"` : type, transfer };
}

// Gives the declared reading, and when the signature does not cover the message type, a second reading by
// what the bytes show.
export function bodyReadings(
  body: Buffer,
  contentType: string | undefined,
  transfer: string | undefined,
  declaredSigned: boolean,
): BodyReading[] {
  const readings = [readBody(body, contentType, transfer)];
  if (!declaredSigned) {
    const sniffed = sniffMime(body, contentType);
    readings.push(readBody(body, sniffed.contentType, sniffed.transfer));
  }
  return readings;
}
