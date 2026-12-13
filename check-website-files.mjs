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

/** Fetches every listed file and compares it. Returns how many matched and what did not. */
export async function checkWebsiteFiles(list, fetchImpl = fetch) {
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
          const res = await fetchImpl(new URL(file, origin), { cache: 'no-store' });
          if (!res.ok) {
            problems.push(`${origin}${file}: HTTP ${res.status}`);
            continue;
          }
          const got = createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex');
          if (got === expected) matched += 1;
          else problems.push(`${origin}${file}: different (served sha256 ${got})`);
        } catch (err) {
          problems.push(`${origin}${file}: ${err instanceof Error ? err.message : String(err)}`);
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
  process.exitCode = problems.length === 0 ? 0 : 1;
}
