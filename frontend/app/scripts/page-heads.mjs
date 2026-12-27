// Writes a page's name, description and link preview into its HTML file.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACTIVE_COUNTRY } from '../src/countries/active.mjs';
import { fillCountry } from '../src/i18n/countryCopy.mjs';
import { aboutOf, nameOf, PLAIN_NAME } from '../src/routes/publicPages.mjs';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SITE = 'https://collectivvsa.com';
export const PREVIEW = { file: 'link-preview.png', width: 1200, height: 630 };
const previewPicture = () => existsSync(join(APP, 'src', 'themes', 'collectivvsa', 'public', PREVIEW.file)) && existsSync(join(APP, 'src', 'themes', 'collectivvsa', 'icons'));

let copy;
export function english(key, values = {}) {
  if (!copy) {
    const read = (...parts) => JSON.parse(readFileSync(join(APP, 'src', ...parts), 'utf8'));
    copy = fillCountry(read('i18n', 'locales', 'en.json'), read('countries', ACTIVE_COUNTRY, 'en.json'), 'page-heads/en');
  }
  const text = key.split('.').reduce((at, part) => at?.[part], copy);
  if (typeof text !== 'string') throw new Error(`page-heads: en.json has no text at ${key}`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name] ?? '');
}

const attr = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const OURS = /\n[ \t]*(?:<title>[^<]*<\/title>|<meta name="(?:description|twitter:[a-z]+)"[^>]*>|<meta property="og:[a-z:_]+"[^>]*>|<link rel="canonical"[^>]*>)/g;

export function headTags(page) {
  const name = page ? nameOf(page, english) : PLAIN_NAME;
  const about = page ? aboutOf(page, english) : english('landing.subtitle');
  const tags = [`<meta name="description" content="${attr(about)}" />`, `<title>${attr(name)}</title>`];
  if (!page) return tags;
  const address = SITE + page.path;
  tags.push(
    `<link rel="canonical" href="${address}" />`,
    '<meta property="og:type" content="website" />',
    `<meta property="og:site_name" content="${PLAIN_NAME}" />`,
    `<meta property="og:title" content="${attr(name)}" />`,
    `<meta property="og:description" content="${attr(about)}" />`,
    `<meta property="og:url" content="${address}" />`,
  );
  if (previewPicture()) {
    tags.push(
      `<meta property="og:image" content="${SITE}/${PREVIEW.file}" />`,
      `<meta property="og:image:width" content="${PREVIEW.width}" />`,
      `<meta property="og:image:height" content="${PREVIEW.height}" />`,
      `<meta property="og:image:alt" content="${attr(`${PLAIN_NAME}. ${english('landing.title1')} ${english('landing.title2Highlight')}`)}" />`,
      '<meta name="twitter:card" content="summary_large_image" />',
    );
  }
  return tags;
}

export function withHead(html, page) {
  const found = html.match(OURS) ?? [];
  if (!found.some((tag) => tag.includes('<title>')) || !found.some((tag) => tag.includes('name="description"'))) {
    throw new Error('page-heads: no <title> and description to replace');
  }
  const at = html.search(OURS);
  const rest = html.replace(OURS, '');
  return rest.slice(0, at) + headTags(page).map((tag) => `\n    ${tag}`).join('') + rest.slice(at);
}
