// Warns the organizers, before they save, that moving a strike's start voids the check-in code already
// posted, since the server binds a code to its strike's start. Worked out on this device from the group
// summary.
export function postedCodeWillChange(
  checkinActive: boolean,
  currentStrikeDate: string | null,
  pickedStrikeDate: string,
): boolean {
  if (!checkinActive || !currentStrikeDate || !pickedStrikeDate) return false;
  const current = new Date(currentStrikeDate).getTime();
  const picked = new Date(pickedStrikeDate).getTime();
  if (Number.isNaN(current) || Number.isNaN(picked)) return false;
  return current !== picked;
}
