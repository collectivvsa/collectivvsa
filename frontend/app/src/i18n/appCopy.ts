// The app's wording in each language: the shared text with the active country's wording filled in.
import sharedEn from './locales/en.json';
import sharedEs from './locales/es.json';
import { fillCountry } from './countryCopy.mjs';
import { COUNTRY } from '../countries';
import type { Language } from './language';

type CountryWords<L extends Language> = Omit<(typeof COUNTRY)['copy'][L], `_${string}` | '@slots'>;

export const en = fillCountry(sharedEn, COUNTRY.copy.en, `${COUNTRY.id}/en`) as typeof sharedEn & CountryWords<'en'>;
export const es = fillCountry(sharedEs, COUNTRY.copy.es, `${COUNTRY.id}/es`) as typeof sharedEs & CountryWords<'es'>;

export const appCopy: Readonly<Record<Language, Record<string, unknown>>> = { en, es };
