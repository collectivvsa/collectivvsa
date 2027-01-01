// Draws the public reading pages with the app's own code and writes their plain text to a file, for page-text.mjs.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const [out, mode, ...paths] = process.argv.slice(2);

const words = (html) => html.replace(/<[^>]+>/g, ' ').trim().split(/\s+/).length;

const { window } = new JSDOM('<!doctype html><html lang="en"><body></body></html>', { url: 'https://collectivvsa.com/' });
window.localStorage.setItem('collectivvsa-language', 'en');
for (const name of ['document', 'localStorage', 'sessionStorage', 'location', 'history', 'navigator', 'HTMLElement', 'Element', 'Node', 'DOMParser']) {
  Object.defineProperty(globalThis, name, { value: window[name], configurable: true, writable: true });
}
Object.defineProperty(globalThis, 'window', { value: window, configurable: true });
const vite = await createServer({
  root: APP,
  configFile: join(APP, 'vite.config.ts'),
  mode,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  const { startTranslations } = await vite.ssrLoadModule('/src/i18n/start.ts');
  const { drawPage } = await vite.ssrLoadModule('/src/pageText/drawPage.ts');
  await startTranslations();
  const text = {};
  for (const path of [...paths].sort((a, b) => Number(a === '/demo') - Number(b === '/demo'))) {
    text[path] = await drawPage(path);
    if (!/<h1[ >]/.test(text[path]) || words(text[path]) < 40) throw new Error(`page-text: ${path} came out with ${words(text[path])} words`);
  }
  writeFileSync(out, JSON.stringify(text), 'utf8');
} finally {
  await vite.close();
}
process.exit(0);
