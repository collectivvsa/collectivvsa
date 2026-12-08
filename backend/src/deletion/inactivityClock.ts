// When an inactive group may be closed automatically, as one rule shared by the sweep, the check made
// again before closing, and the warning, which comes three days ahead.

export const PAST_EVENT_GRACE_DAYS = 7;

export const INACTIVITY_WARN_GRACE_DAYS = 3;

// A group becomes eligible at the latest of: its organizers' last counted activity plus the inactivity
// window (14 days by default), and each strike or meeting date plus seven days. A future event keeps the
// group open.
export function erasableAtSql(activityDays: string, graceDays: string): string {
  return `greatest(
      last_organizer_activity_at + make_interval(days => ${activityDays}),
      coalesce(strike_date, 'epoch'::timestamptz) + make_interval(days => ${graceDays}),
      coalesce(meeting_date, 'epoch'::timestamptz) + make_interval(days => ${graceDays})
    )`;
}
