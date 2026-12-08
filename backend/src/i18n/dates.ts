// Formats a date in a notification. The server knows no reader's time zone, so it gives the weekday and
// date alone, in the country's westernmost time zone, so the date shown is never later than the reader's
// own.
import type { Locale } from './locale.js';
import { COUNTRY } from '../countries/index.js';

export const NOTICE_DATE_TIME_ZONE = COUNTRY.noticeTimeZone;

export function formatNoticeDate(date: Date, locale: Locale): string {
  return new Intl.DateTimeFormat([...COUNTRY.noticeDateTags[locale]], { dateStyle: 'full', timeZone: NOTICE_DATE_TIME_ZONE }).format(date);
}
