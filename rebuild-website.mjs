// Rebuilds collectivvsa.com from this repository and compares every file of the build with website-files.json, the
// list published with each release.
//
//   node rebuild-website.mjs [--skip-install]          (Node.js and npm)
//
// 1. Downloads the CollectivvsA look's pictures, which this repository leaves out, from the addresses the list gives,
//    and checks each against the list.
// 2. Installs the web app's packages and builds it with the settings production used, which the list records.
// 3. Compares every file each site serves, as the list names it, with the file the build made.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { download, STALE_LIST_HINT } from './check-website-files.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(ROOT, 'frontend', 'app');
const list = JSON.parse(readFileSync(path.join(ROOT, 'website-files.json'), 'utf8'));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
if (!list.build?.env || !list.pictures) throw new Error('website-files.json has no build settings or pictures to rebuild with');

// 1. The pictures, each checked against the hash the list gives for the address it is fetched from. A picture the site
// no longer serves as listed most likely means a release newer than this list. The build and step 3 never ask the site.
const staleList = (problem) => new Error(`${problem}\n${STALE_LIST_HINT}`);
let downloaded = 0;
let present = 0;
for (const [file, address] of Object.entries(list.pictures)) {
  if (!file.startsWith('frontend/app/src/themes/') || file.split('/').includes('..')) throw new Error(`unexpected picture path ${file}`);
  const url = new URL(address);
  const expected = list.sites[url.origin]?.[url.pathname];
  if (!expected) throw new Error(`${address} is not a file the list names`);
  const target = path.join(ROOT, ...file.split('/'));
  if (existsSync(target) && sha256(readFileSync(target)) === expected) {
    present += 1;
    continue;
  }
  const { ok, status, body } = await download(url);
  if (!ok) throw staleList(`${address}: HTTP ${status}`);
  if (sha256(body) !== expected) throw staleList(`${address} is not the file the list names`);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, body);
  downloaded += 1;
}
console.log(`pictures: ${downloaded} downloaded, ${present} already here`);

// 2. The build, from a clean output folder, with production's settings.
if (process.version !== list.build.node) {
  console.log(`note: production was built on Node.js ${list.build.node}, and this is ${process.version}`);
}
const env = { ...process.env, ...list.build.env };
rmSync(path.join(APP, 'dist'), { recursive: true, force: true });
if (!process.argv.includes('--skip-install')) execSync('npm ci --no-audit --no-fund', { cwd: APP, stdio: 'inherit', env });
execSync('npm run build', { cwd: APP, stdio: 'inherit', env });

// 3. Every listed file against the build.
const problems = [];
let matched = 0;
const listed = new Set();
for (const [origin, files] of Object.entries(list.sites)) {
  for (const [file, expected] of Object.entries(files)) {
    listed.add(file);
    const built = path.join(APP, 'dist', ...file.slice(1).split('/'));
    if (!existsSync(built)) problems.push(`${origin}${file}: not in the build`);
    else if (sha256(readFileSync(built)) === expected) matched += 1;
    else problems.push(`${origin}${file}: built differently`);
  }
}
const unserved = readdirSync(path.join(APP, 'dist'), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => `/${path.relative(path.join(APP, 'dist'), path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join('/')}`)
  .filter((file) => !listed.has(file));
for (const problem of problems) console.log(problem);
if (unserved.length) console.log(`built but served by neither site: ${unserved.join(', ')}`);
console.log(`${matched} files identical to the list of ${list.date}, ${problems.length} not.`);
process.exitCode = problems.length === 0 ? 0 : 1;
