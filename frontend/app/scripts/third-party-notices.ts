// Writes the license text of every third-party package that ships into one file served with the app, and
// stops the build when a shipped package's license cannot be accounted for.
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';

export const NOTICES_FILE = 'third-party-notices.txt';

export const ELECTIONS: Record<string, string> = {
  jszip: 'MIT',
  sjcl: 'BSD-2-Clause',
  'type-fest': 'MIT',
};

export const EMITTING_TOOLS = ['vite', 'tailwindcss', 'vite-plugin-pwa'];

export const EMBEDDED_PACKAGES: Record<string, string[]> = {
  '@cloudflare/blindrsa-ts': ['sjcl'],
};

export interface EmbeddedComponent {
  name: string;
  licence: string;
  what: string;
  file: string;
}

export const EMBEDDED_COMPONENTS: Record<string, EmbeddedComponent[]> = {
  'zxing-wasm@3.1.0': [
    { name: 'zxing-cpp', licence: 'Apache-2.0', what: 'the barcode reader compiled into the QR code decoder (zxing_reader.wasm)', file: 'zxing-cpp.txt' },
    { name: 'zxing-wasm C++ bindings', licence: 'Apache-2.0', what: 'zxing-wasm’s own C++ (src/cpp/ZXingWasm.cpp), compiled into the same decoder', file: 'zxing-wasm-cpp.txt' },
    { name: 'stb', licence: 'Public domain, or MIT', what: 'the image library the decoder links', file: 'stb.txt' },
    { name: 'Emscripten', licence: 'MIT and University of Illinois/NCSA', what: 'the compiler whose runtime is built into the decoder', file: 'emscripten.txt' },
    { name: 'musl', licence: 'MIT', what: 'the C library Emscripten compiles into the decoder', file: 'musl.txt' },
  ],
};

export interface NoticeOptions {
  appRoot?: string;
  shippedModuleIds?: string[];
  productionDirs?: string[];
  dataDir?: string;
  elections?: Record<string, string>;
  tools?: string[];
  embeddedPackages?: Record<string, string[]>;
  embeddedComponents?: Record<string, EmbeddedComponent[]>;
}

interface Pkg {
  name: string;
  version: string;
  licence: string;
  dir: string;
  embeddedIn?: string;
}

const key = (p: { name: string; version: string }) => `${p.name}@${p.version}`;

function licenceOf(manifest: { license?: unknown; licenses?: unknown }): string {
  const l = manifest.license ?? manifest.licenses;
  if (typeof l === 'string') return l;
  if (Array.isArray(l)) return l.map((x) => (typeof x === 'string' ? x : (x as { type?: string }).type)).join(' OR ');
  if (l && typeof l === 'object' && 'type' in l) return String((l as { type: unknown }).type);
  return 'UNKNOWN';
}

function readPkg(dir: string): Pkg | null {
  const file = join(dir, 'package.json');
  if (!existsSync(file)) return null;
  const m = JSON.parse(readFileSync(file, 'utf8')) as { name?: string; version?: string; license?: unknown; licenses?: unknown };
  if (!m.name || !m.version) return null;
  return { name: m.name, version: m.version, licence: licenceOf(m), dir };
}

export function dropDevOnly(appRoot: string, dirs: string[]): string[] {
  const lockFile = join(appRoot, 'package-lock.json');
  if (!existsSync(lockFile)) return dirs;
  const lock = JSON.parse(readFileSync(lockFile, 'utf8')) as { packages?: Record<string, { dev?: boolean }> };
  const entries = lock.packages ?? {};
  return dirs.filter((dir) => entries[relative(appRoot, dir).replace(/\\/g, '/')]?.dev !== true);
}

const productionCache = new Map<string, string[]>();
export function productionPackageDirs(appRoot: string): string[] {
  const cached = productionCache.get(appRoot);
  if (cached) return cached;
  let out: string;
  try {
    out = execSync('npm ls --all --omit=dev --parseable', { cwd: appRoot, encoding: 'utf8', maxBuffer: 64 << 20 });
  } catch (err) {
    throw new Error(`third-party notices: npm ls failed in ${appRoot}; run npm ci first.\n${String((err as { stdout?: string }).stdout ?? err)}`);
  }
  const listed = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(1);
  const dirs = dropDevOnly(appRoot, listed);
  productionCache.set(appRoot, dirs);
  return dirs;
}

export function packageDirOf(id: string): string | null {
  const clean = id.replace(/^\0/, '').split('?')[0].replace(/\\/g, '/');
  const at = clean.lastIndexOf('/node_modules/');
  if (at < 0) return null;
  const rest = clean.slice(at + '/node_modules/'.length).split('/');
  const name = rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0];
  return `${clean.slice(0, at)}/node_modules/${name}`;
}

const storedName = (p: { name: string; version: string }) => `${p.name.replace('/', '+')}@${p.version}.txt`;

function readText(file: string): string {
  return readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n').trimEnd();
}

function readStored(file: string): { source: string; text: string } {
  const raw = readText(file);
  const m = raw.match(/^Source: (.+)\n\n([\s\S]+)$/);
  if (!m) throw new Error(`third-party notices: ${file} must start with "Source: ..." and a blank line.`);
  return { source: m[1], text: m[2] };
}

const RULE = '='.repeat(80);
const THIN = '-'.repeat(80);

// What counts as shipping: every production dependency, every package found in the built files, the build
// tools that write code into them, and code one package copies or compiles in.
export function buildNotices(
  options: NoticeOptions = {},
): { text: string; packages: string[]; components: number; inBundle: string[] } {
  const appRoot = options.appRoot ?? process.cwd();
  const dataDir = options.dataDir ?? join(appRoot, 'scripts', 'third-party-notices');
  const elections = options.elections ?? ELECTIONS;
  const tools = options.tools ?? EMITTING_TOOLS;
  const embeddedPackages = options.embeddedPackages ?? EMBEDDED_PACKAGES;
  const embeddedComponents = options.embeddedComponents ?? EMBEDDED_COMPONENTS;
  const problems: string[] = [];

  const all = new Map<string, Pkg>();
  const production = new Set<string>();
  for (const dir of options.productionDirs ?? productionPackageDirs(appRoot)) {
    const p = readPkg(dir);
    if (!p) continue;
    production.add(key(p));
    all.set(key(p), p);
  }

  for (const name of tools) {
    const p = readPkg(join(appRoot, 'node_modules', name));
    if (p) all.set(key(p), p);
    else problems.push(`${name} is listed as a tool that emits code into the build, and is not installed.`);
  }
  const toolNames = new Set(tools);

  const inBundle = new Set<string>();
  for (const id of options.shippedModuleIds ?? []) {
    const dir = packageDirOf(id);
    if (!dir) continue;
    const p = readPkg(dir);
    if (!p) continue;
    inBundle.add(key(p));
    if (production.has(key(p)) || toolNames.has(p.name)) continue;
    problems.push(
      `${key(p)} ships in the bundle but is not a production dependency: move it to "dependencies" so the licence inventory counts it.`,
    );
  }

  for (const host of [...all.values()]) {
    for (const name of embeddedPackages[host.name] ?? []) {
      const p = readPkg(join(host.dir, 'node_modules', name)) ?? readPkg(join(appRoot, 'node_modules', name));
      if (!p) {
        problems.push(`${key(host)} carries a copy of ${name}, which is not installed to take its licence from.`);
        continue;
      }
      all.set(key(p), { ...p, embeddedIn: host.name });
    }
  }

  const texts = new Map<string, { source?: string; body: string }>();
  const usedStored = new Set<string>();
  for (const p of all.values()) {
    const files = readdirSync(p.dir)
      .filter((f) => /^(licen[cs]e|copying|notice)/i.test(f) && statSync(join(p.dir, f)).isFile())
      .sort((a, b) => Number(/^notice/i.test(a)) - Number(/^notice/i.test(b)) || (a < b ? -1 : 1));
    const hasLicence = files.some((f) => !/^notice/i.test(f));
    const stored = join(dataDir, 'licences', storedName(p));
    if (hasLicence) {
      if (existsSync(stored)) problems.push(`${key(p)} now ships its own licence file: delete licences/${storedName(p)}.`);
      const body = files.length === 1
        ? readText(join(p.dir, files[0]))
        : files.map((f) => `[${f}]\n${readText(join(p.dir, f))}`).join('\n\n');
      texts.set(key(p), { body });
    } else if (existsSync(stored)) {
      usedStored.add(storedName(p));
      const s = readStored(stored);
      const own = files.map((f) => `\n\n[${f}]\n${readText(join(p.dir, f))}`).join('');
      texts.set(key(p), { source: s.source, body: s.text + own });
    } else {
      problems.push(
        `${key(p)} (${p.licence}) has no licence file: find its text and store it as scripts/third-party-notices/licences/${storedName(p)}, first line "Source: ...".`,
      );
    }
    if (p.licence === 'UNKNOWN') problems.push(`${key(p)} declares no licence in its package.json.`);
    if (/\bOR\b/.test(p.licence)) {
      const choice = elections[p.name];
      const offered = p.licence.replace(/[()]/g, ' ').split(/\s+/).filter((t) => t && t !== 'OR' && t !== 'AND');
      if (!choice) problems.push(`${key(p)} is dual-licensed (${p.licence}) and needs a choice in ELECTIONS, made by a person.`);
      else if (!offered.includes(choice)) problems.push(`ELECTIONS chooses ${choice} for ${p.name}, which ${p.licence} does not offer.`);
    }
  }
  const storedDir = join(dataDir, 'licences');
  if (existsSync(storedDir)) {
    for (const f of readdirSync(storedDir)) {
      if (!usedStored.has(f) && !problems.some((x) => x.includes(f))) {
        problems.push(`licences/${f} matches nothing that ships: delete it, or the version it was checked for has moved.`);
      }
    }
  }

  const components = new Map<string, EmbeddedComponent[]>();
  const hostNames = new Set(Object.keys(embeddedComponents).map((k) => k.slice(0, k.lastIndexOf('@'))));
  for (const p of all.values()) {
    if (!hostNames.has(p.name)) continue;
    const list = embeddedComponents[key(p)];
    if (!list) {
      problems.push(`${key(p)} compiles in third-party code and this version has not been checked: see what it builds in, then key EMBEDDED_COMPONENTS and the embedded/ folder by it.`);
      continue;
    }
    components.set(key(p), list);
    for (const c of list) {
      if (!existsSync(join(dataDir, 'embedded', key(p), c.file))) problems.push(`embedded/${key(p)}/${c.file} is missing.`);
    }
  }
  for (const k of Object.keys(embeddedComponents)) {
    if (!all.has(k)) problems.push(`EMBEDDED_COMPONENTS lists ${k}, which does not ship.`);
  }
  const embeddedRoot = join(dataDir, 'embedded');
  if (existsSync(embeddedRoot)) {
    for (const d of readdirSync(embeddedRoot)) {
      if (!embeddedComponents[d]) problems.push(`embedded/${d} is not in EMBEDDED_COMPONENTS: delete it, or key the map by it.`);
    }
  }

  if (problems.length) {
    throw new Error(`third-party notices: refusing to build until a person looks at these.\n  - ${[...new Set(problems)].join('\n  - ')}`);
  }

  const sorted = [...all.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1));
  const out: string[] = [
    'Open-source software in this app',
    '',
    'The app includes the open-source software below. Each part is used under its own license, reproduced',
    'as its authors published it. Where a package offers a choice of licenses, the one used here is named.',
    '',
  ];
  let componentCount = 0;
  for (const p of sorted) {
    const t = texts.get(key(p))!;
    const choice = /\bOR\b/.test(p.licence) ? `, used here under ${elections[p.name]}` : '';
    out.push(RULE, `${p.name} ${p.version}`, `License: ${p.licence}${choice}`);
    if (p.embeddedIn) out.push(`A copy of it is included inside ${p.embeddedIn}`);
    if (t.source) out.push(`Text from: ${t.source}`);
    out.push(THIN, '', t.body, '');
    for (const c of components.get(key(p)) ?? []) {
      componentCount += 1;
      const s = readStored(join(dataDir, 'embedded', key(p), c.file));
      out.push(RULE, `${c.name}, compiled into ${p.name} ${p.version}`, `What it is: ${c.what}`, `License: ${c.licence}`, `Text from: ${s.source}`, THIN, '', s.text, '');
    }
  }
  return { text: `${out.join('\n')}\n`, packages: sorted.map(key), components: componentCount, inBundle: [...inBundle].sort() };
}

function moduleIdsOf(bundle: Record<string, { type: string; moduleIds?: string[] }>): string[] {
  return Object.values(bundle).flatMap((o) => (o.type === 'chunk' ? (o.moduleIds ?? []) : []));
}

// Each built script and stylesheet starts with one comment line that points to the notices file.
export const NOTICES_POINTER = `/*! Open-source licenses for the code in this file: /${NOTICES_FILE} */\n`;

export function withNoticesPointer(fileName: string, content: string): string | null {
  if (/\.m?js$/.test(fileName)) return content.startsWith(NOTICES_POINTER) ? content : NOTICES_POINTER + content;
  if (!fileName.endsWith('.css')) return null;
  if (content.includes(NOTICES_POINTER)) return content;
  const charset = /^@charset "[^"]*";\s*/.exec(content)?.[0] ?? '';
  return charset + NOTICES_POINTER + content.slice(charset.length);
}

export function pointWrittenFilesToNotices(dir: string, fileNames: string[]): number {
  let marked = 0;
  for (const name of fileNames) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    const before = readFileSync(file, 'utf8');
    const after = withNoticesPointer(name, before);
    if (after === null) continue;
    if (after !== before) writeFileSync(file, after);
    marked += 1;
  }
  return marked;
}

export function thirdPartyNotices(appRoot = process.cwd()): Plugin {
  return {
    name: 'third-party-notices',
    apply: 'build',
    generateBundle(_options, bundle) {
      const { text, packages, components, inBundle } = buildNotices({ appRoot, shippedModuleIds: moduleIdsOf(bundle) });
      this.emitFile({ type: 'asset', fileName: NOTICES_FILE, source: text });
      console.log(`[third-party-notices] ${packages.length} packages and ${components} compiled-in parts; the app's chunks hold ${inBundle.length} of the packages`);
    },
    writeBundle(options, bundle) {
      const marked = options.dir ? pointWrittenFilesToNotices(options.dir, Object.keys(bundle)) : 0;
      console.log(`[third-party-notices] ${marked} scripts and stylesheets open with a line pointing to the file`);
    },
  };
}

// The service worker's build is checked the same way.
export function serviceWorkerShipsOnlyProduction(appRoot = process.cwd()): Plugin {
  return {
    name: 'third-party-notices:service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const { inBundle } = buildNotices({ appRoot, shippedModuleIds: moduleIdsOf(bundle) });
      console.log(`[third-party-notices] the service worker bundles ${inBundle.length} packages, all covered: ${inBundle.join(', ')}`);
    },
    writeBundle(options, bundle) {
      const marked = options.dir ? pointWrittenFilesToNotices(options.dir, Object.keys(bundle)) : 0;
      console.log(`[third-party-notices] the service worker: ${marked} file opens with the line, of ${Object.keys(bundle).join(', ')} in ${options.dir ?? '(no dir)'}`);
    },
  };
}
