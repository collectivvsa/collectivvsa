// The confirmed part of a count, as the words after it. The server applies the small-number rule, so a
// confirmed part under five reads as fewer than 5, never the number.
import type { TFunction } from 'i18next';
import type { SplitCount, VerificationMethod } from '../../api/types';

export function splitPart(t: TFunction, split: SplitCount | null | undefined, method: VerificationMethod): string | null {
  if (!split) return null;
  const inPerson = method === 'in_person';
  if (split.confirmedUnder5) return t(inPerson ? 'counts.partVouchedFew' : 'counts.partVerifiedFew');
  if (split.confirmed === null) return null;
  return t(inPerson ? 'counts.partVouched' : 'counts.partVerified', { count: split.confirmed });
}

// In a group that takes code-only joins, the pledge gauge counts only vouched or verified pledges, with
// the total said beside it.
export function confirmedPledges(
  t: TFunction,
  initiative: { verificationMethod: VerificationMethod; split?: { pledges: SplitCount } | null },
): { confirmed: number | null; note: string } | undefined {
  const pledges = initiative.split?.pledges;
  if (!pledges) return undefined;
  const key = initiative.verificationMethod === 'in_person' ? 'committee.gaugeNoteInPerson' : 'committee.gaugeNoteVerified';
  return { confirmed: pledges.confirmed, note: t(key, { total: pledges.all }) };
}
