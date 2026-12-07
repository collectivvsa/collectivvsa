import type { Industry } from './industries';
import { COUNTRY, type UnionLink } from '../../countries';

export type { UnionLink };

export const UNION_LOCATOR: UnionLink = COUNTRY.union.locator;

export function unionsForIndustry(industry: string | null): UnionLink[] {
  if (industry == null) return [];
  const byIndustry: Partial<Record<Industry, readonly UnionLink[]>> = COUNTRY.union.byIndustry;
  return [...(byIndustry[industry as Industry] ?? [])];
}
