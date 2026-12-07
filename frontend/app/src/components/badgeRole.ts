export type BadgeRole = 'organizer' | 'coOrganizer' | 'member' | 'operator';

export function badgeFill(standing: BadgeRole): { fill: string; ink: string } {
  if (standing === 'operator') return { fill: 'var(--color-gold)', ink: 'var(--color-on-gold)' };
  if (standing === 'organizer') return { fill: 'var(--color-red)', ink: 'var(--color-on-red)' };
  if (standing === 'coOrganizer') return { fill: 'var(--color-teal)', ink: 'var(--color-on-teal)' };
  return { fill: 'var(--color-gold)', ink: 'var(--color-on-gold)' };
}
