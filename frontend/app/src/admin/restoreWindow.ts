// Counts the window for putting a withheld post back after its author's counter-notice: 10 to 14 business
// days after the day an operator recorded it. Business days are Monday to Friday in the operator's own
// time zone, and holidays are not skipped.

export const RESTORE_MIN_BUSINESS_DAYS = 10;
export const RESTORE_MAX_BUSINESS_DAYS = 14;

const isWeekend = (d: Date): boolean => d.getDay() === 0 || d.getDay() === 6;

export function businessDaysAfter(from: Date, n: number): Date {
  let day = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  let counted = 0;
  while (counted < n) {
    day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    if (!isWeekend(day)) counted += 1;
  }
  return day;
}

export function restoreWindow(recordedAt: string | Date): { earliest: Date; latest: Date } {
  const from = recordedAt instanceof Date ? recordedAt : new Date(recordedAt);
  return {
    earliest: businessDaysAfter(from, RESTORE_MIN_BUSINESS_DAYS),
    latest: businessDaysAfter(from, RESTORE_MAX_BUSINESS_DAYS),
  };
}
