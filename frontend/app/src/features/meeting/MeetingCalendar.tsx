// The meeting card's calendar picture, drawn by the active theme. Decorative.
import { formatDateTime } from '../../i18n/dates';
import { useActiveTheme } from '../../themes/store';

export function MeetingCalendar({ date }: { date: string }) {
  const { art } = useActiveTheme();
  const d = new Date(date);
  return (
    <art.MeetingCalendar
      month={formatDateTime(d, { month: 'long' }).toUpperCase()}
      day={String(d.getDate())}
      weekday={formatDateTime(d, { weekday: 'long' }).toUpperCase()}
    />
  );
}
