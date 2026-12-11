// The line a composer shows when a post was not sent: a paused group, a mute, an edit someone else saved
// first, or a text this device cannot seal yet, which is never sent plain instead.
import type { TFunction } from 'i18next';
import { ApiError, describeError } from '../../api/client';
import { SEALING_LOCKED } from './sealedComposer';
import { lookForKeysNow } from '../e2ee/lookForKeys';

export function composerErrorMessage(t: TFunction, err: unknown, genericKey: string): string {
  if (err instanceof ApiError && err.code === 'initiative_frozen') return t('feed.frozenNotice');
  if (isMuteRefusal(err)) return t('participantChat.mutedError');
  if (err instanceof ApiError && err.code === 'edit_conflict') return t('feedEdit.conflictNotice');
  return sealingLockedMessage(t, err) ?? describeError(t, err, genericKey);
}

export function sealingLockedMessage(t: TFunction, err: unknown): string | null {
  if (!(err instanceof ApiError && SEALED_TOO_EARLY.has(err.code))) return null;
  if (err.code !== SEALING_LOCKED) lookForKeysNow();
  return t('inviteWords.lockedMessage');
}

export const SEALED_TOO_EARLY: ReadonlySet<string> = new Set([SEALING_LOCKED, 'key_not_newest', 'team_key_not_newest']);

export function isPauseRefusal(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'initiative_frozen';
}

export function isMuteRefusal(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'chat_disabled';
}
