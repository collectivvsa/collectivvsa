// After the build, adds the API's origin to the Content-Security-Policy in the output's headers file: to
// connect-src (as https and wss) and to img-src. With no API address set, connect-src stays 'self'.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const HEADERS = 'dist/_headers';
if (!existsSync(HEADERS)) {
  console.error(`[inject-csp-origin] ${HEADERS} not found — run this after 'vite build'.`);
  process.exit(1);
}

const raw = process.env.VITE_API_BASE_URL;
if (!raw) {
  console.warn("[inject-csp-origin] VITE_API_BASE_URL unset — leaving connect-src 'self' (fine for a same-origin API deploy).");
  process.exit(0);
}

let origin;
try {
  origin = new URL(raw).origin;
} catch {
  console.error(`[inject-csp-origin] VITE_API_BASE_URL is not a valid URL: ${raw}`);
  process.exit(1);
}
const wsOrigin = origin.replace(/^http/, 'ws');

// Only the app's own Content-Security-Policy line is changed, never the demo page's, and the build fails
// if its directives are not found.
const lines = readFileSync(HEADERS, 'utf8').split('\n');
let changed = false;
let block = null;
for (let i = 0; i < lines.length; i++) {
  if (/^[^\s#]/.test(lines[i])) block = lines[i].trim();
  if (block !== '/*') continue;
  if (!/^\s*Content-Security-Policy:/.test(lines[i])) continue;
  const before = lines[i];
  lines[i] = lines[i]
    .replace("connect-src 'self'", `connect-src 'self' ${origin} ${wsOrigin}`)
    .replace("img-src 'self' blob: data:", `img-src 'self' blob: data: ${origin}`);
  if (lines[i] !== before) changed = true;
}
if (!changed) {
  console.error('[inject-csp-origin] Content-Security-Policy directives not found in _headers — did the policy change?');
  process.exit(1);
}
writeFileSync(HEADERS, lines.join('\n'));
console.log(`[inject-csp-origin] pinned API origin ${origin} (+ ${wsOrigin}) into ${HEADERS}`);
