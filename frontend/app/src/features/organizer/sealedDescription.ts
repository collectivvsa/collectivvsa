import type { TFunction } from 'i18next';
import { ApiError } from '../../api/client';
import type { InitiativeSummary } from '../../api/types';
import { heldSession } from '../../crypto/groupKeyStore';
import { openedFieldText, type Opened } from '../../crypto/openedTexts';
import { sealText } from '../../crypto/postText';
import { refuseTooLong, SEALING_LOCKED, TEXT_LIMITS } from '../feed/sealedComposer';
import { shown } from '../feed/sealedPoll';

type Described = Pick<InitiativeSummary, 'description' | 'descriptionSealed'>;

export function descriptionOpened(initiative: Described): Opened | null {
  if (initiative.description === null || initiative.description === undefined) return null;
  return initiative.descriptionSealed ? openedFieldText(initiative.description, 'initiative-description') : { state: 'open', text: initiative.description };
}

export function descriptionShown(initiative: Described, t: TFunction): string | null {
  const opened = descriptionOpened(initiative);
  return opened ? shown(opened, t) : null;
}

export async function descriptionBody(initiativeId: string, value: string): Promise<{ description: string } | { descriptionSealed: string }> {
  const text = value.trim();
  if (text === '') return { description: '' };
  refuseTooLong(text, TEXT_LIMITS.description);
  const held = heldSession();
  if (!held || held.initiativeId !== initiativeId || held.keys.size === 0) throw new ApiError(409, SEALING_LOCKED);
  return { descriptionSealed: await sealText(held.keys, { initiativeId, purpose: 'initiative-description', channel: 'all' }, text) };
}
