// Dates, times and numbers, formatted in the app's language with the active country's conventions, not the
// browser's.
import { getLanguage, type Language } from './language';
import { COUNTRY } from '../countries';

export function localeTags(language: Language = getLanguage()): string[] {
  return [...COUNTRY.dateTags[language]];
}

type When = string | number | Date;

const asDate = (when: When): Date => (when instanceof Date ? when : new Date(when));

const DATE_TIME_DEFAULT: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
};

let displayTimeZone: string | undefined;

// On the demo page only, times are shown in the made-up group's own time zone.
export function showTimesIn(timeZone: string): void {
  displayTimeZone = timeZone;
}

const zoned = (options: Intl.DateTimeFormatOptions | undefined): Intl.DateTimeFormatOptions | undefined =>
  displayTimeZone ? { ...options, timeZone: displayTimeZone } : options;

export function formatDateTime(when: When, options?: Intl.DateTimeFormatOptions): string {
  return asDate(when).toLocaleString(localeTags(), zoned(options ?? DATE_TIME_DEFAULT));
}

export function shortDateTime(when: When): string {
  return formatDateTime(when, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function formatDate(when: When, options?: Intl.DateTimeFormatOptions): string {
  return asDate(when).toLocaleDateString(localeTags(), zoned(options));
}

export function formatTime(when: When, options?: Intl.DateTimeFormatOptions): string {
  return asDate(when).toLocaleTimeString(localeTags(), zoned(options));
}

export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return value.toLocaleString(localeTags(), options);
}
