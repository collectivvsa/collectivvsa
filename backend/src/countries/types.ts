import type { Locale } from '../i18n/locale.js';

export interface BackendCountry {
  readonly id: string;
  readonly noticeDateTags: Readonly<Record<Locale, readonly string[]>>;
  readonly noticeTimeZone: string;
  readonly policyTimeZone: string;
}
