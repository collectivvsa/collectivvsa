// The workplace industries an organizer may choose for a group. The choice filters the union directory and
// labels the union handoff packet.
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

export function isIndustry(value: unknown): value is Industry {
  return typeof value === 'string' && (INDUSTRIES as readonly string[]).includes(value);
}
