// The team's public contact address, the address of the app's published source code, and the optional link
// to tip the team. None of these is the in-app support chat.
export const CONTACT_EMAIL = import.meta.env.VITE_CONTACT_EMAIL ?? 'team@collectivvsa.com';

export const SOURCE_CODE_URL = import.meta.env.VITE_SOURCE_CODE_URL ?? 'https://github.com/collectivvsa/collectivvsa';
// The tip link, or none when it is not set, in which case the tip button is not shown.
export const DONATE_URL: string | null = import.meta.env.VITE_DONATE_URL ?? null;
