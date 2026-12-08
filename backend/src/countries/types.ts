// What the server needs to know about a country: how a notification date is written, in which time zone,
// and which time zone a policy edition's date is read in.
import type { Locale } from '../i18n/locale.js';

export interface BackendCountry {
  readonly id: string;
  readonly noticeDateTags: Readonly<Record<Locale, readonly string[]>>;
  readonly noticeTimeZone: string;
  readonly policyTimeZone: string;
}
