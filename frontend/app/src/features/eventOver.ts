export function isEventOver(start: string | null | undefined, end?: string | null, now: Date = new Date()): boolean {
  const last = end ?? start;
  if (!last) return false;
  const day = new Date(last);
  if (Number.isNaN(day.getTime())) return false;
  const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1, 0, 0, 0, 0);
  return now.getTime() >= dayEnd.getTime();
}

export function isEventWindowOpen(
  start: string | null | undefined,
  end?: string | null,
  now: Date = new Date(),
): boolean {
  if (!start) return false;
  const first = new Date(start);
  if (Number.isNaN(first.getTime())) return false;
  const dayStart = new Date(first.getFullYear(), first.getMonth(), first.getDate(), 0, 0, 0, 0);
  return now.getTime() >= dayStart.getTime() && !isEventOver(start, end, now);
}
