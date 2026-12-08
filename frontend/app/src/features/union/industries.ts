// The industry choices a group can set, kept the same as the server's list.
export const INDUSTRIES = [
  'healthcare',
  'education',
  'retail',
  'food_service',
  'manufacturing',
  'warehouse_logistics',
  'tech',
  'hospitality',
  'transportation',
  'public_sector',
  'nonprofit',
  'construction',
  'media_arts',
  'other',
] as const;

export type Industry = (typeof INDUSTRIES)[number];

export function isIndustry(value: string | null): value is Industry {
  return value != null && (INDUSTRIES as readonly string[]).includes(value);
}
