// The active country, which the app reads only through here.
import type { CountryDefinition } from './types';
import us from './us';
import { ACTIVE_COUNTRY } from './active.mjs';

const COUNTRIES = { us } as const satisfies Record<string, CountryDefinition>;

export const COUNTRY: (typeof COUNTRIES)[keyof typeof COUNTRIES] = COUNTRIES[ACTIVE_COUNTRY];
export { linkFor } from './types';
export type { CountryDefinition, CountryLink, UnionLink } from './types';
