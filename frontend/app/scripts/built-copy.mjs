// Prepares the app's wording for the build: one file for each language, with the operator console's wording
// in files of its own.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACTIVE_COUNTRY } from '../src/countries/active.mjs';
import { fillCountry } from '../src/i18n/countryCopy.mjs';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
export const CONSOLE_SECTIONS = ['admin', 'approvals', 'professionalConsole', 'requestLog'];

export const sharedFile = (language) => join(SRC, 'i18n', 'locales', `${language}.json`);
export const countryFile = (language) => join(SRC, 'countries', ACTIVE_COUNTRY, `${language}.json`);
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function filled(language) {
  const all = fillCountry(read(sharedFile(language)), read(countryFile(language)), `${ACTIVE_COUNTRY}/${language}`);
  return Object.fromEntries(Object.entries(all).filter(([key]) => !key.startsWith('_')));
}

function complete(copy, english) {
  const out = { ...copy };
  for (const [key, value] of Object.entries(english)) {
    if (!(key in out)) out[key] = value;
    else if (isObject(value) && isObject(out[key])) out[key] = complete(out[key], value);
  }
  return out;
}

function withManyPlural(node) {
  if (!isObject(node)) return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    out[key] = withManyPlural(value);
    const plural = key.match(/^(.*)_other$/);
    if (plural && !(`${plural[1]}_many` in node)) out[`${plural[1]}_many`] = value;
  }
  return out;
}

export function builtCopy(language) {
  const own = filled(language);
  const all = language === 'en' ? own : complete(withManyPlural(own), filled('en'));
  const app = {};
  const console_ = {};
  for (const [key, value] of Object.entries(all)) (CONSOLE_SECTIONS.includes(key) ? console_ : app)[key] = value;
  for (const section of CONSOLE_SECTIONS) if (!(section in console_)) throw new Error(`built-copy: ${language} has no section ${section}`);
  return { app, console: console_ };
}
