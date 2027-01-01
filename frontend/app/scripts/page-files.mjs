#!/usr/bin/env node
// After the build, writes one HTML file for each reading page, and the plain file that every other address,
// an invite link included, is served.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PUBLIC_PAGES } from '../src/routes/publicPages.mjs';
import { withHead } from './page-heads.mjs';
import { textOf, withText } from './page-text.mjs';

const dist = join(process.cwd(), 'dist');
const entry = join(dist, 'index.html');
if (!existsSync(entry)) {
  console.error('[page-files] dist/index.html is missing: run this after the build.');
  process.exit(1);
}
const html = readFileSync(entry, 'utf8');
if (!html.includes('<div class="page-text"')) {
  console.error('[page-files] dist/index.html does not carry its own words.');
  process.exit(1);
}
writeFileSync(join(dist, 'app.html'), withText(withHead(html, null), null));
const written = PUBLIC_PAGES.filter((page) => page.file.startsWith('page-'));
const text = textOf(written.map((page) => page.path));
for (const page of written) writeFileSync(join(dist, page.file), withText(withHead(html, page), text[page.path]));
console.log(`[page-files] wrote app.html and ${written.length} page files.`);
