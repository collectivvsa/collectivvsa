// The web app's build: removes editors' notes from the wording files, bundles the themes, writes the
// third-party notices, builds the service worker, and refuses a release build without a published policy
// version.
import { defineConfig } from 'vite';
import { loadEnv, searchForWorkspaceRoot, type PluginOption } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { createReadStream, existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { serviceWorkerShipsOnlyProduction, thirdPartyNotices } from './scripts/third-party-notices.ts';
import { withHead } from './scripts/page-heads.mjs';
import { textOf, withText } from './scripts/page-text.mjs';
import { builtCopy, countryFile, sharedFile } from './scripts/built-copy.mjs';
import { PUBLIC_PAGES } from './src/routes/publicPages.mjs';

// Every wording file loses its "_" notes for editors, so only the app's wording ships.
export const isLocaleFile = (id: string): boolean =>
  /src\/(?:i18n\/locales|countries\/[a-z]+)\/[A-Za-z0-9_-]+\.json$/.test(id.replace(/\\/g, '/'));

export function stripUnderscoreKeys(code: string): string {
  const parsed = JSON.parse(code) as Record<string, unknown>;
  for (const key of Object.keys(parsed)) if (key.startsWith('_')) delete parsed[key];
  return JSON.stringify(parsed);
}

const stripCopyDocs = (): PluginOption => ({
  name: 'strip-copy-docs',
  enforce: 'pre',
  apply: 'build',
  transform(code, id) {
    if (!isLocaleFile(id)) return null;
    return { code: stripUnderscoreKeys(code), map: null };
  },
});

// Every theme folder present with its pictures is bundled. A configured list decides which themes a member
// may choose, the first being the default.
export const THEME_ID = /^[a-z0-9-]+$/;

function themeFolders(root: string): Array<{ name: string; pictures: boolean }> {
  const dir = join(root, 'src', 'themes');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, 'index.ts')))
    .map((entry) => ({ name: entry.name, pictures: existsSync(join(dir, entry.name, 'icons')) }));
}

export function discoverThemes(root: string): string[] {
  return themeFolders(root).filter((t) => t.pictures).map((t) => t.name);
}

export function themesWithoutPictures(root: string): string[] {
  return themeFolders(root).filter((t) => !t.pictures).map((t) => t.name);
}

export interface ThemePlan {
  readonly carried: readonly string[];
  readonly offered: readonly string[];
  readonly absent: readonly string[];
}

export function resolveThemes(requested: string | undefined, available: readonly string[]): ThemePlan {
  const bad = available.filter((id) => !THEME_ID.test(id));
  if (bad.length) throw new Error(`Theme folder names may hold only a-z, 0-9 and '-': ${bad.join(', ')}.`);
  if (available.length === 0) throw new Error('No theme folder in src/themes/: the app needs at least one.');
  const carried = [...available].sort((a, b) => (a === 'collectivvsa' ? -1 : b === 'collectivvsa' ? 1 : a.localeCompare(b)));
  const list = (requested ?? '').split(',').map((id) => id.trim()).filter(Boolean);
  const malformed = list.filter((id) => !THEME_ID.test(id));
  if (malformed.length) throw new Error(`VITE_THEMES names ${malformed.join(', ')}, which cannot be a theme folder's name.`);
  if (new Set(list).size !== list.length) throw new Error(`VITE_THEMES names a theme twice: ${list.join(', ')}.`);
  if (list.length === 0) return { carried, offered: carried, absent: [] };
  const offered = list.filter((id) => carried.includes(id));
  const absent = list.filter((id) => !carried.includes(id));
  return { carried, offered: offered.length ? offered : [carried[0]!], absent };
}

export function themePublicFiles(root: string, carried: readonly string[]): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const owner = new Map<string, string>();
  for (const theme of carried) {
    const dir = join(root, 'src', 'themes', theme, 'public');
    if (!existsSync(dir)) continue;
    const walk = (at: string) => {
      for (const entry of readdirSync(at, { withFileTypes: true })) {
        const file = join(at, entry.name);
        if (entry.isDirectory()) {
          walk(file);
          continue;
        }
        const served = relative(dir, file).split(sep).join('/');
        const clash = owner.get(served) ?? (existsSync(join(root, 'public', served)) ? 'public' : undefined);
        if (clash) throw new Error(`cva-themes: ${served} is in both ${clash} and the ${theme} theme's public folder.`);
        owner.set(served, `the ${theme} theme`);
        out.push([served, file]);
      }
    };
    walk(dir);
  }
  return out;
}

// The browser and home-screen icons are the default theme's, the same whatever theme a member picks.
export const SITE_ICONS = [
  'favicon.ico',
  'icon.svg',
  'apple-touch-icon-180x180.png',
  'pwa-64x64.png',
  'pwa-192x192.png',
  'pwa-512x512.png',
  'maskable-icon-512x512.png',
  'admin-apple-touch-icon-180x180.png',
  'admin-pwa-64x64.png',
  'admin-pwa-192x192.png',
  'admin-pwa-512x512.png',
  'admin-maskable-icon-512x512.png',
] as const;

export function themeSiteIcons(root: string, theme: string): Array<[string, string]> {
  const dir = join(root, 'src', 'themes', theme, 'icons');
  const present = existsSync(dir) ? readdirSync(dir) : [];
  const missing = SITE_ICONS.filter((name) => !present.includes(name));
  const extra = present.filter((name) => !(SITE_ICONS as readonly string[]).includes(name));
  if (missing.length || extra.length) {
    throw new Error(
      `cva-themes: the ${theme} theme's icons/ ${missing.length ? `lacks ${missing.join(', ')}` : ''}${missing.length && extra.length ? ' and ' : ''}${extra.length ? `holds ${extra.join(', ')}, which is not a site icon` : ''}.`,
    );
  }
  return SITE_ICONS.map((name) => [name, join(dir, name)]);
}

export function readThemeChrome(root: string, theme: string): { dark: string; light: string } {
  const source = readFileSync(join(root, 'src', 'themes', theme, 'index.ts'), 'utf8');
  const match = /\bchrome: \{ dark: '(#[0-9a-fA-F]{6})', light: '(#[0-9a-fA-F]{6})' \}/.exec(source);
  if (!match) throw new Error(`cva-themes: src/themes/${theme}/index.ts has no \`chrome: { dark: '#rrggbb', light: '#rrggbb' }\`.`);
  return { dark: match[1]!, light: match[2]! };
}

// The operator console's install manifest, with its own start address and identity, so it installs as a
// separate app.
export function adminManifest(chrome: { light: string }): string {
  return `${JSON.stringify(
    {
      name: 'CollectivvsA Console',
      short_name: 'Console',
      description: 'The CollectivvsA console.',
      theme_color: chrome.light,
      background_color: chrome.light,
      display: 'standalone',
      start_url: '/admin',
      id: '/admin',
      scope: '/admin',
      icons: [
        { src: '/admin-pwa-64x64.png', sizes: '64x64', type: 'image/png' },
        { src: '/admin-pwa-192x192.png', sizes: '192x192', type: 'image/png' },
        { src: '/admin-pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        { src: '/admin-maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    null,
    2,
  )}\n`;
}

export function isAppEntry(root: string, filename: string): boolean {
  const file = resolve(filename);
  return file === resolve(root, 'index.html') || file === resolve(root, 'admin.html') || file === resolve(root, 'demo.html');
}

export function stampThemeColor(html: string, colour: string): string {
  const meta = /<meta name="theme-color" content="#[0-9a-fA-F]{6}" \/>/;
  if (!meta.test(html)) throw new Error('cva-themes: no <meta name="theme-color" content="#rrggbb" /> to stamp.');
  return html.replace(meta, `<meta name="theme-color" content="${colour}" />`);
}

const STATIC_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

export function themeStaticFiles(root: string, plan: ThemePlan): Array<[string, string]> {
  const files = themePublicFiles(root, plan.carried);
  const taken = new Set(files.map(([served]) => served));
  for (const [served, file] of themeSiteIcons(root, plan.offered[0]!)) {
    if (taken.has(served) || existsSync(join(root, 'public', served))) {
      throw new Error(`cva-themes: ${served} is a site icon, and is also in public/ or a theme's public folder.`);
    }
    files.push([served, file]);
  }
  return files;
}

export function stampThemes(html: string, offered: readonly string[]): string {
  const tag = /<html lang="en">/;
  if (!tag.test(html)) throw new Error('cva-themes: no <html lang="en"> tag to stamp the themes into.');
  return html.replace(tag, `<html lang="en" data-theme="${offered[0]}" data-themes="${offered.join(' ')}">`);
}

const VIRTUAL_THEMES = 'virtual:cva-themes';

const themes = (): PluginOption => {
  let plan: ThemePlan = { carried: [], offered: [], absent: [] };
  let root = process.cwd();
  let base = '/';
  let statics = new Map<string, string>();
  let generated = new Map<string, string>();
  let chrome = { dark: '', light: '' };
  return {
    name: 'cva-themes',
    configResolved(config) {
      root = config.root;
      base = config.base;
      plan = resolveThemes(loadEnv(config.mode, process.cwd(), '').VITE_THEMES, discoverThemes(root));
      statics = new Map(themeStaticFiles(root, plan));
      chrome = readThemeChrome(root, plan.offered[0]!);
      if (existsSync(join(root, 'public', 'admin.webmanifest'))) {
        throw new Error('cva-themes: public/admin.webmanifest would shadow the generated one; remove it.');
      }
      generated = new Map([['admin.webmanifest', adminManifest(chrome)]]);
      const withoutPictures = themesWithoutPictures(root);
      if (withoutPictures.length) {
        config.logger.warn(
          `cva-themes: left out ${withoutPictures.join(', ')}: the folder has its code but not its pictures (no icons/), ` +
            'as in the public repository. To rebuild collectivvsa.com, run node rebuild-website.mjs at the repository root.',
        );
      }
      if (plan.absent.length) {
        config.logger.warn(
          `cva-themes: VITE_THEMES names ${plan.absent.join(', ')}, with no folder in src/themes/; offering ${plan.offered.join(', ')}.`,
        );
      }
    },
    resolveId(id) {
      return id === VIRTUAL_THEMES ? `\0${VIRTUAL_THEMES}` : null;
    },
    load(id) {
      if (id !== `\0${VIRTUAL_THEMES}`) return null;
      const file = (theme: string) => JSON.stringify(join(root, 'src', 'themes', theme, 'index.ts').replace(/\\/g, '/'));
      return [
        ...plan.carried.map((theme, i) => `import theme${i} from ${file(theme)};`),
        `export const THEMES = [${plan.carried.map((_, i) => `theme${i}`).join(', ')}];`,
        `export const THEME_IDS = ${JSON.stringify(plan.carried)};`,
        `export const OFFERED_IDS = ${JSON.stringify(plan.offered)};`,
      ].join('\n');
    },
    transformIndexHtml(html, ctx) {
      const stamped = stampThemes(html, plan.offered);
      return isAppEntry(root, ctx.filename) ? stampThemeColor(stamped, chrome.light) : stamped;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = decodeURIComponent((req.url ?? '').split('?')[0]!);
        const served = path.startsWith(base) ? path.slice(base.length) : undefined;
        const made = served === undefined ? undefined : generated.get(served);
        if (made !== undefined) {
          res.setHeader('Content-Type', STATIC_TYPES[extname(served!).toLowerCase()] ?? 'application/octet-stream');
          res.end(made);
          return;
        }
        const file = served === undefined ? undefined : statics.get(served);
        if (!file) return next();
        res.setHeader('Content-Type', STATIC_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream');
        createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const [served, file] of statics) this.emitFile({ type: 'asset', fileName: served, source: readFileSync(file) });
      for (const [served, source] of generated) this.emitFile({ type: 'asset', fileName: served, source });
    },
  };
};

// The service worker's list of files is sorted, so the build comes out the same on every operating system.
export function sortPrecacheEntries<T extends { url: string }>(entries: T[]): { manifest: T[]; warnings: string[] } {
  return { manifest: [...entries].sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0)), warnings: [] };
}

// The demo page registers no service worker: a visitor there never downloads the app's offline copy.
export function withoutWorkerRegistration(html: string): string {
  const tag = /\s*<script id="vite-plugin-pwa:register-sw" src="\/registerSW\.js"(?: defer)?><\/script>/;
  if (!tag.test(html)) throw new Error('demo.html: the service worker registration script was not where it is removed from');
  return html.replace(tag, '');
}

function demoPageWithoutWorker(): PluginOption {
  return {
    name: 'cva-demo-page-without-worker',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler: (html, ctx) => (resolve(ctx.filename).endsWith(`${sep}demo.html`) ? withoutWorkerRegistration(html) : html),
    },
  };
}

// Gives the app its wording one language at a time, and the operator console's wording apart.
const COPY_MODULE = /^\0?virtual:(app|console)-copy\/(en|es)$/;
const copyByLanguage = (): PluginOption => ({
  name: 'cva-app-copy',
  enforce: 'pre',
  resolveId: (id) => (COPY_MODULE.test(id) ? `\0${id}` : null),
  load(id) {
    const asked = id.startsWith('\0') ? id.match(COPY_MODULE) : null;
    if (!asked) return null;
    const [, part, language] = asked;
    for (const l of ['en', language!]) for (const file of [sharedFile(l), countryFile(l)]) this.addWatchFile(file);
    const copy = builtCopy(language!)[part as 'app' | 'console'];
    return `export default JSON.parse(${JSON.stringify(JSON.stringify(copy))});`;
  },
});

// The reader's language starts downloading with the page (src/i18n/early.ts).
const EARLY = 'src/i18n/early.ts';
const earlyCopy = (): PluginOption => ({
  name: 'cva-early-copy',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(_html, ctx) {
      if (!resolve(ctx.filename).endsWith(`${sep}index.html`)) return [];
      const chunk = Object.values(ctx.bundle ?? {}).find((c) => c.type === 'chunk' && c.isEntry && c.name === 'early');
      if (!chunk) throw new Error(`cva-early-copy: ${EARLY} was not built`);
      return [{ tag: 'script', attrs: { type: 'module', async: true, crossorigin: true, src: `/${chunk.fileName}` }, injectTo: 'head-prepend' }];
    },
  },
});

// Asks for the lettering of the first screen together with the code, so the page does not move when it comes.
const FIRST_FONTS = [/^assets\/space-grotesk-latin-700-normal-[\w-]+\.woff2$/, /^assets\/ibm-plex-sans-latin-400-normal-[\w-]+\.woff2$/, /^assets\/ibm-plex-mono-latin-400-normal-[\w-]+\.woff2$/];
const firstFonts = (): PluginOption => ({
  name: 'cva-first-fonts',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(_html, ctx) {
      const files = Object.keys(ctx.bundle ?? {});
      return FIRST_FONTS.flatMap((wanted) => files.filter((file) => wanted.test(file))).map((file) => ({
        tag: 'link',
        attrs: { rel: 'preload', href: `/${file}`, as: 'font', type: 'font/woff2', crossorigin: true },
        injectTo: 'head-prepend' as const,
      }));
    },
  },
});

// The front page's and the demo page's files get their own name and link preview (scripts/page-heads.mjs), and
// their own words, for whoever reads them without JavaScript (scripts/page-text.mjs).
const pageHeads = (): PluginOption => {
  let root = process.cwd();
  let mode = 'production';
  let text: Record<string, string> | undefined;
  return {
    name: 'cva-page-heads',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      mode = config.mode;
    },
    transformIndexHtml(html, ctx) {
      const page = PUBLIC_PAGES.find((p) => resolve(root, p.file) === resolve(ctx.filename));
      if (!page) return html;
      text ??= textOf(PUBLIC_PAGES.filter((p) => !p.file.startsWith('page-')).map((p) => p.path), mode);
      return withText(withHead(html, page), text[page.path]!);
    },
  };
};

export default defineConfig(({ command, mode }) => {
  const siteChrome = readThemeChrome(
    process.cwd(),
    resolveThemes(loadEnv(mode, process.cwd(), '').VITE_THEMES, discoverThemes(process.cwd())).offered[0]!,
  );
  // A release build is refused unless it names a published policy version, because the app blocks joining
  // and creating groups when its version differs from the server's.
  if (command === 'build') {
    const env = loadEnv(mode, process.cwd(), '');
    if (env.VITE_ALLOW_DRAFT_POLICY !== '1') {
      const v = env.VITE_POLICY_VERSION;
      if (!v || v.startsWith('draft')) {
        throw new Error(
          `Refusing to build the frontend: VITE_POLICY_VERSION is ${v ? `a draft placeholder ('${v}')` : 'missing'}. ` +
            "Set it to the backend's published POLICY_VERSION for this release — they MUST match or usePolicyGate " +
            'blocks every signup — or set VITE_ALLOW_DRAFT_POLICY=1 for a non-release build (CI compile-check / local).',
        );
      }
    }
  }

  return {
  plugins: [
    themes(),
    copyByLanguage(),
    firstFonts(),
    earlyCopy(),
    pageHeads(),
    stripCopyDocs(),
    react(),
    tailwindcss(),
    thirdPartyNotices(),
    // The service worker stores the app's built files for offline use, but not avatars, tutorial pictures,
    // the operator console's files, the demo page's, or the reading pages' own files and their link picture.
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      strategies: 'injectManifest',
      srcDir: 'src/pwa',
      filename: 'serviceWorker.ts',
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2,wasm}'],
        globIgnores: ['app.html', 'page-*.html', 'link-preview.png', 'avatars/**', 'tutorial/**', 'admin.html', 'admin-*.png', 'assets/admin-*.js', 'demo.html', 'assets/demo-*.js'],
        buildPlugins: { vite: [serviceWorkerShipsOnlyProduction()] },
        manifestTransforms: [sortPrecacheEntries],
      },
      devOptions: {
        enabled: true,
        type: 'module',
        navigateFallback: 'index.html',
        suppressWarnings: true,
      },
      manifest: {
        name: 'CollectivvsA',
        short_name: 'CollectivvsA',
        description: 'Explore organizing at work privately, while protecting participant identity.',
        theme_color: siteChrome.light,
        background_color: siteChrome.light,
        display: 'standalone',
        start_url: '/',
        id: '/',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
    demoPageWithoutWorker(),
  ],
  // Three entry pages: the member app, the operator console and the demo.
  build: {
    rollupOptions: {
      input: {
        main: new URL('./index.html', import.meta.url).pathname,
        admin: new URL('./admin.html', import.meta.url).pathname,
        demo: new URL('./demo.html', import.meta.url).pathname,
        early: new URL(`./${EARLY}`, import.meta.url).pathname,
      },
      output: {
        chunkFileNames: (chunk) => {
          const copy = chunk.moduleIds.length === 1 ? chunk.moduleIds[0]!.match(COPY_MODULE) : null;
          if (copy) return `assets/${copy[1] === 'console' ? 'admin-' : ''}copy-${copy[2]}-[hash].js`;
          return chunk.moduleIds.length > 0 && chunk.moduleIds.every((id) => id.replace(/\\/g, '/').includes('/src/demo/'))
            ? 'assets/demo-[name]-[hash].js'
            : 'assets/[name]-[hash].js';
        },
      },
    },
  },
  server: {
    port: 5173,
    fs: {
      allow: [searchForWorkspaceRoot(process.cwd()), dirname(realpathSync(join(process.cwd(), 'node_modules', 'zxing-wasm', 'package.json')))],
    },
  },
  };
});
