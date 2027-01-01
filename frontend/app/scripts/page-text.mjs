// Puts each public reading page's own words into its HTML file, so that it can be read without JavaScript. They
// are taken from the page as the app draws it, and hidden where the app runs.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const STYLE = [
  '\n    <style>',
  'html[style] .page-text { display: none }',
  'html:not([style]) body { display: flex; flex-direction: column }',
  'html:not([style]) #root { display: contents }',
  '.page-text { order: 1 }',
  '</style>',
].join('\n      ').replace('\n      </style>', '\n    </style>');
const OPEN = '\n<div class="page-text" lang="en">\n';
const CLOSE = '\n</div><!-- /page-text -->';
const OURS = new RegExp(`${OPEN}[\\s\\S]*?${CLOSE}`);
const STARTING = '<p class="starting">Collectivvs<span>A</span></p>';

export function withText(html, text) {
  const bare = html.replace(OURS, '').replace(STYLE, '');
  if (text === null) return bare;
  if (bare.split(STARTING).length !== 2 || bare.split('</title>').length !== 2) throw new Error('page-text: no place in the file to put the words');
  return bare.replace('</title>', () => `</title>${STYLE}`).replace(STARTING, () => `${STARTING}${OPEN}${text}${CLOSE}`);
}

export function textOf(paths, mode = 'production') {
  const dir = mkdtempSync(join(tmpdir(), 'page-text-'));
  const out = join(dir, 'text.json');
  try {
    execFileSync(process.execPath, [join(APP, 'scripts', 'page-text-draw.mjs'), out, mode, ...paths], { cwd: APP, stdio: ['ignore', 'ignore', 'inherit'], timeout: 180_000, env: { ...process.env, NODE_ENV: 'production' } });
    return JSON.parse(readFileSync(out, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
