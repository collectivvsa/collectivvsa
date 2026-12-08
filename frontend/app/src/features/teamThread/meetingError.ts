// The words shown when a meeting invitation, an answer or a held mark does not go through.
import type { TFunction } from 'i18next';
import { ApiError, describeError } from '../../api/client';
import { sealingLockedMessage } from '../feed/composerError';

export function meetingErrorMessage(t: TFunction, err: unknown): string {
  if (err instanceof ApiError && (err.code === 'meeting_started' || err.code === 'meeting_held')) return t('meetings.errorStarted');
  return sealingLockedMessage(t, err) ?? describeError(t, err, 'organizerFeed.errorGeneric');
}
