// The SHA-256 of the four legal documents this build shows (Terms, Privacy Policy, Acceptable Use Policy,
// Community Standards), per published language. It is sent with each acceptance, so the record names the
// text that was shown.
import { heldCopy } from '../i18n/copies';
import type { Language } from '../i18n/language';
import { loadCopy } from '../i18n/loadCopy';

export const POLICY_DOCUMENT_KEYS = ['terms', 'privacyPolicy', 'acceptableUse', 'communityStandards'] as const;

export const POLICY_TEXT_LANGUAGES = ['en', 'es'] as const;
export type PolicyTextLanguage = (typeof POLICY_TEXT_LANGUAGES)[number];

// The language the documents are actually shown in: where no legal text is published in the reader's
// language, they see, and accept, the English.
export function displayedPolicyLanguage(language: string | undefined): PolicyTextLanguage {
  const base = (language ?? '').split('-')[0];
  return (POLICY_TEXT_LANGUAGES as readonly string[]).includes(base) ? (base as PolicyTextLanguage) : 'en';
}

// The hashed input: the four documents as JSON, in a fixed order, without the page's buttons and labels.
export function policyTextDigestInput(language: PolicyTextLanguage = 'en'): string {
  const legal = heldCopy(language)?.legal as Record<string, unknown> | undefined;
  if (!legal) throw new Error(`No locale bundle for policy language "${language}"`);
  const documents: Record<string, unknown> = {};
  for (const key of POLICY_DOCUMENT_KEYS) {
    const doc = legal[key];
    if (doc === undefined) {
      throw new Error(`Locale "${language}" is registered in POLICY_TEXT_LANGUAGES but has no legal.${key}`);
    }
    documents[key] = doc;
  }
  return JSON.stringify(documents);
}

const pending = new Map<string, Promise<string>>();

export function policyTextSha256(language: PolicyTextLanguage = 'en'): Promise<string> {
  let inFlight = pending.get(language);
  if (!inFlight) {
    inFlight = (async () => {
      await loadCopy(language satisfies Language);
      const bytes = new TextEncoder().encode(policyTextDigestInput(language));
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    })();
    inFlight.catch(() => pending.delete(language));
    pending.set(language, inFlight);
  }
  return inFlight;
}
