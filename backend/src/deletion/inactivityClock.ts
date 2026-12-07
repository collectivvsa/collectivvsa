export const PAST_EVENT_GRACE_DAYS = 7;

export const INACTIVITY_WARN_GRACE_DAYS = 3;

export function erasableAtSql(activityDays: string, graceDays: string): string {
  return `greatest(
      last_organizer_activity_at + make_interval(days => ${activityDays}),
      coalesce(strike_date, 'epoch'::timestamptz) + make_interval(days => ${graceDays}),
      coalesce(meeting_date, 'epoch'::timestamptz) + make_interval(days => ${graceDays})
    )`;
}
