// The line shown when a suggestion on a document was not sent: the locked line when this device cannot
// seal it yet, a line of its own when sending again would not help, and otherwise a general one.
import type { TFunction } from 'i18next';
import { ApiError, describeError } from '../../api/client';
import { sealingLockedMessage } from '../feed/composerError';

const SAID_AS_THEMSELVES: ReadonlySet<string> = new Set(['update_required', 'author_key_mismatch']);

export function suggestionErrorMessage(t: TFunction, err: unknown): string {
  const locked = sealingLockedMessage(t, err);
  if (locked) return locked;
  if (err instanceof ApiError && SAID_AS_THEMSELVES.has(err.code)) return describeError(t, err, 'documents.suggestError');
  return t('documents.suggestError');
}
