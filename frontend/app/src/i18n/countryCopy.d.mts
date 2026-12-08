// Type declarations for the country wording filler.
export declare const COUNTRY_MARKER: '@country';
export declare const SLOT_PREFIX: '@country:';
export declare const SLOTS_KEY: '@slots';
export declare function fillCountry<T>(shared: T, country: Record<string, unknown>, label?: string): T;
export declare function countryMarkers(shared: unknown): { path: string; slot: string | null }[];
