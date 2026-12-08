// Fetches a company's public DKIM key from the server, by DNS over HTTPS through Cloudflare. Lookups are
// not cached.
import { isDnsName } from './dkim.js';
import type { KeyLookup, KeyLookupResult } from './verifySentMessage.js';

export const DOH_ENDPOINT = 'https://cloudflare-dns.com/dns-query';
const TIMEOUT_MS = 5000;
const TYPE_CNAME = 5;
const TYPE_TXT = 16;

interface DohAnswer {
  name?: string;
  type?: number;
  data?: string;
}

export function joinTxtChunks(data: string): string {
  const chunks = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!.replace(/\\(.)/g, '$1'));
  return chunks.length > 0 ? chunks.join('') : data;
}

// Several key records at one name count as no key.
export function parseDohResponse(body: unknown): KeyLookupResult {
  const answers = (body as { Status?: number; Answer?: DohAnswer[] } | null)?.Answer;
  if ((body as { Status?: number } | null)?.Status !== 0 || !Array.isArray(answers)) return { txt: null, cnames: [] };
  const cnames = answers
    .filter((a) => a.type === TYPE_CNAME && typeof a.data === 'string')
    .map((a) => a.data!.toLowerCase().replace(/\.$/, ''));
  const txts = answers.filter((a) => a.type === TYPE_TXT && typeof a.data === 'string').map((a) => joinTxtChunks(a.data!));
  return { txt: txts.length === 1 ? txts[0]! : null, cnames };
}

export function createDohKeyLookup(fetchImpl: typeof fetch = fetch): KeyLookup {
  return async (selector, domain) => {
    const name = `${selector}._domainkey.${domain}`;
    if (!isDnsName(selector) || !isDnsName(domain)) return { txt: null, cnames: [] };
    const url = `${DOH_ENDPOINT}?name=${encodeURIComponent(name)}&type=TXT`;
    const res = await fetchImpl(url, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return { txt: null, cnames: [] };
    return parseDohResponse(await res.json());
  };
}
