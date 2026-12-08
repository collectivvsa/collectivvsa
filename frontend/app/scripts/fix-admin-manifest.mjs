#!/usr/bin/env node
// After the build, removes the member app's manifest link from the operator console's page, and fails the
// build unless exactly one link, the console's own, remains.
import { readFileSync, writeFileSync } from 'node:fs';

const FILE = new URL('../dist/admin.html', import.meta.url);
const MEMBER_LINK = /<link rel="manifest" href="\/manifest\.webmanifest"\s*\/?>/g;
const ANY_LINK = /<link[^>]+rel="manifest"[^>]*>/g;

let html;
try {
  html = readFileSync(FILE, 'utf8');
} catch {
  console.error(
    'fix-admin-manifest: dist/admin.html is missing. It is a build INPUT (vite.config.ts\n' +
      "rollupOptions.input.admin) and the operator console's install depends on it. If the second\n" +
      'entry was removed, remove the /admin rewrites in firebase.json and this script with it.',
  );
  process.exit(1);
}

const withoutComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '');

const before = withoutComments(html).match(ANY_LINK) ?? [];
html = html.replace(MEMBER_LINK, '');
const after = withoutComments(html).match(ANY_LINK) ?? [];

if (after.length !== 1 || !after[0].includes('/admin.webmanifest')) {
  console.error(
    `fix-admin-manifest: expected exactly one operator manifest link in dist/admin.html, found ` +
      `${after.length}: ${JSON.stringify(after)}\n` +
      `(before stripping the injected member link: ${JSON.stringify(before)})\n` +
      'An installed operator app would open whichever of these the browser picked.',
  );
  process.exit(1);
}

writeFileSync(FILE, html);
console.log(`fix-admin-manifest: dist/admin.html links ${after[0].match(/href="([^"]+)"/)[1]} and nothing else.`);
