// The color of a badge for each standing: organizer, co-organizer, member, or, inside the console, operator
// or labor organizer.
export type BadgeRole = 'organizer' | 'coOrganizer' | 'member' | 'operator' | 'professional';

export function badgeFill(standing: BadgeRole): { fill: string; ink: string } {
  if (standing === 'operator' || standing === 'professional') return { fill: 'var(--color-gold)', ink: 'var(--color-on-gold)' };
  if (standing === 'organizer') return { fill: 'var(--color-red)', ink: 'var(--color-on-red)' };
  if (standing === 'coOrganizer') return { fill: 'var(--color-teal)', ink: 'var(--color-on-teal)' };
  return { fill: 'var(--color-gold)', ink: 'var(--color-on-gold)' };
}
