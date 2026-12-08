// The area names, sealed: the organizers' browser seals each name with the group key when the list is
// saved, and each member's app opens them for the screen. The server stores them as they come.
import type { TFunction } from 'i18next';
import { ApiError } from '../../api/client';
import type { Area, AreaInput } from '../../api/noShortcuts';
import { heldSession } from '../../crypto/groupKeyStore';
import { openedFieldText, type Opened } from '../../crypto/openedTexts';
import { sealText } from '../../crypto/postText';
import { refuseTooLong, SEALING_LOCKED, TEXT_LIMITS } from '../feed/sealedComposer';
import { shown } from '../feed/sealedPoll';

export function areaName(area: Area): Opened {
  return area.nameSealed ? openedFieldText(area.name, 'area-name') : { state: 'open', text: area.name };
}

export function areasShown(areas: Area[], t: TFunction): Area[] {
  return areas.map((a) => (a.nameSealed ? { ...a, name: shown(areaName(a), t) } : a));
}

export function areasReadyToEdit(areas: Area[]): 'ready' | 'pending' | 'locked' {
  const states = areas.map((a) => areaName(a).state);
  if (states.includes('locked')) return 'locked';
  if (states.includes('pending')) return 'pending';
  return 'ready';
}

export interface AreaRowToSave {
  id?: string;
  name: string;
  estimate: number | null;
  keepSealed?: string;
}

// Every typed name is sealed. A sealed name this device could not open, left untouched, goes back as
// stored. With no key, a typed name is refused rather than sent plain.
export async function areaNamesBody(initiativeId: string, rows: AreaRowToSave[]): Promise<AreaInput[]> {
  const typed = (r: AreaRowToSave) => r.name.trim() !== '' || r.keepSealed === undefined;
  for (const r of rows) if (typed(r)) refuseTooLong(r.name.trim(), TEXT_LIMITS.area);
  const held = heldSession();
  if (rows.some(typed) && (!held || held.initiativeId !== initiativeId || held.keys.size === 0)) throw new ApiError(409, SEALING_LOCKED);
  return Promise.all(
    rows.map(async (r): Promise<AreaInput> => {
      const base = { ...(r.id ? { id: r.id } : {}), estimate: r.estimate };
      if (!typed(r)) return { ...base, nameSealed: r.keepSealed! };
      return { ...base, nameSealed: await sealText(held!.keys, { initiativeId, purpose: 'area-name', channel: 'all' }, r.name.trim()) };
    }),
  );
}
