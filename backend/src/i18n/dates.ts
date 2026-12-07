import type { Locale } from './locale.js';
import { COUNTRY } from '../countries/index.js';

export const NOTICE_DATE_TIME_ZONE = COUNTRY.noticeTimeZone;

export function formatNoticeDate(date: Date, locale: Locale): string {
  return new Intl.DateTimeFormat([...COUNTRY.noticeDateTags[locale]], { dateStyle: 'full', timeZone: NOTICE_DATE_TIME_ZONE }).format(date);
}
