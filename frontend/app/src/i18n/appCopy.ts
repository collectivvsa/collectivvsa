// The app's wording in each language: the shared text with the active country's wording filled in.
import sharedEn from './locales/en.json';
import sharedEs from './locales/es.json';
import { fillCountry } from './countryCopy.mjs';
import { ACTIVE_COUNTRY } from '../countries/active.mjs';
import us from '../countries/us/copy';
import type { Language } from './language';

const WORDING = { us }[ACTIVE_COUNTRY];

type CountryWords<L extends Language> = Omit<(typeof WORDING)[L], `_${string}` | '@slots'>;

export const en = fillCountry(sharedEn, WORDING.en, `${ACTIVE_COUNTRY}/en`) as typeof sharedEn & CountryWords<'en'>;
export const es = fillCountry(sharedEs, WORDING.es, `${ACTIVE_COUNTRY}/es`) as typeof sharedEs & CountryWords<'es'>;

export const appCopy: Readonly<Record<Language, Record<string, unknown>>> = { en, es };
