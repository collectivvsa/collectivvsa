// Checks that collectivvsa.com and admin.collectivvsa.com serve you exactly the files listed in website-files.json,
// the list published with each release: every file is fetched and its SHA-256 compared with the list.
//
//   node check-website-files.mjs [path/to/website-files.json]      (Node.js 22 or later, no packages needed)
//
// It sees what the sites serve to the computer it runs on, at the moment it runs. A later release replaces the list,
// so compare with the list in the newest release.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * Fetches one file. A network error, or an answer of 429 or 5xx, is tried again, up to three tries in all, so a
 * passing connection problem is not reported as a difference. Returns the status and, when it is OK, the body.
 */
export async function download(url, fetchImpl = fetch, { tries = 3, pauseMs = 1000 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const res = await fetchImpl(url, { cache: 'no-store' });
      const passing = res.status === 429 || res.status >= 500;
      if (!passing || attempt >= tries) {
        return { ok: res.ok, status: res.status, body: res.ok ? Buffer.from(await res.arrayBuffer()) : null };
      }
    } catch (err) {
      if (attempt >= tries) throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, pauseMs * attempt));
  }
}

/** Printed under a difference from the list, because the likeliest cause is a release newer than the list. */
export const STALE_LIST_HINT = 'the site may have been updated since this list; use the newest release.';

/** A network error's message, with its cause when there is one ("fetch failed" alone says little). */
const describe = (err) => {
  if (!(err instanceof Error)) return String(err);
  const cause = err.cause && (err.cause.code ?? err.cause.message ?? String(err.cause));
  return cause ? `${err.message} (${cause})` : err.message;
};

/** Fetches every listed file and compares it. Returns how many matched and what did not. */
export async function checkWebsiteFiles(list, fetchImpl = fetch, options = {}) {
  const problems = [];
  let matched = 0;
  const sites = Object.entries(list.sites ?? {});
  if (sites.length === 0) problems.push('the list names no sites');
  for (const [origin, files] of sites) {
    const queue = Object.entries(files);
    if (queue.length === 0) problems.push(`${origin}: the list names no files`);
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [file, expected] = next;
        try {
          const { ok, status, body } = await download(new URL(file, origin), fetchImpl, options);
          if (!ok) {
            problems.push(`${origin}${file}: HTTP ${status}`);
            continue;
          }
          const got = createHash('sha256').update(body).digest('hex');
          if (got === expected) matched += 1;
          else problems.push(`${origin}${file}: different (served sha256 ${got})`);
        } catch (err) {
          problems.push(`${origin}${file}: ${describe(err)}`);
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
  }
  return { matched, problems };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2] ?? new URL('./website-files.json', import.meta.url);
  const list = JSON.parse(readFileSync(file, 'utf8'));
  const { matched, problems } = await checkWebsiteFiles(list);
  for (const problem of problems) console.log(problem);
  console.log(`${matched} files identical to the list of ${list.date}, ${problems.length} not.`);
  if (problems.length > 0) console.log(STALE_LIST_HINT);
  process.exitCode = problems.length === 0 ? 0 : 1;
}
