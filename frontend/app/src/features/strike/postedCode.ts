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
