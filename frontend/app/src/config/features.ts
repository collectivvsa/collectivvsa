export const MEDIA_UPLOADS_ENABLED = import.meta.env.VITE_MEDIA_UPLOADS_ENABLED === 'true';

export const SMS_NOTIFICATIONS_ENABLED = import.meta.env.VITE_SMS_NOTIFICATIONS_ENABLED === 'true';

export const ADS_PAGE_ENABLED = import.meta.env.VITE_ADS_PAGE_ENABLED === 'true';

export const MOMENT_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;
const sealedSince = import.meta.env.VITE_V313_SEALED_SINCE;
export const V313_SEALED_SINCE: string | null =
  typeof sealedSince === 'string' && MOMENT_WITH_OFFSET.test(sealedSince) && !Number.isNaN(Date.parse(sealedSince))
    ? new Date(sealedSince).toISOString()
    : null;

