// The United States: notification dates in US English and Latin American Spanish, shown in the westernmost
// US time zone, and policy dates read in California's time zone.
import type { BackendCountry } from './types.js';

export const US: BackendCountry = {
  id: 'us',
  noticeDateTags: { en: ['en-US'], es: ['es-419', 'es'] },
  noticeTimeZone: 'Pacific/Pago_Pago',
  policyTimeZone: 'America/Los_Angeles',
};
