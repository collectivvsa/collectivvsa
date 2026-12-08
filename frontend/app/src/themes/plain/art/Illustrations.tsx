// The plain theme's decorative tiles for the strike, the meeting, the sign-in clipboard, the flyer, the
// pen and the structure test.
import type { FlyerPostProps, MeetingCalendarProps, StructureTestMarkProps } from '../../art';
import { LINE_ART, LINE_NOTE_MARKS, type IconNode } from '../icons';
import { LineIcon } from '../LineMark';

function IconTile({ node, tone }: { node: IconNode; tone: string }) {
  return (
    <div
      aria-hidden="true"
      className="grid aspect-square w-full place-items-center rounded-xl"
      style={{ background: `color-mix(in oklab, ${tone} 16%, transparent)`, color: tone }}
    >
      <LineIcon node={node} className="h-1/2 w-1/2" />
    </div>
  );
}

export function PlainStrikeMegaphone() {
  return <IconTile node={LINE_NOTE_MARKS.megaphone} tone="var(--color-red)" />;
}

export function PlainSignInClipboard() {
  return <IconTile node={LINE_ART.clipboard} tone="var(--color-gold)" />;
}

export function PlainStructureTestMark({ corner }: StructureTestMarkProps) {
  return (
    <div className="relative -ml-3.5 -mt-3.5 w-[86px] shrink-0 sm:w-[108px]">
      <IconTile node={LINE_NOTE_MARKS.tally} tone="var(--color-olive)" />
      {corner(0)}
    </div>
  );
}

export function PlainMeetingCalendar({ month, day, weekday }: MeetingCalendarProps) {
  return (
    <div aria-hidden="true" className="w-full overflow-hidden rounded-xl border border-border bg-surface text-center">
      <div className="truncate bg-red px-1 py-1 text-[10px] font-semibold tracking-wide text-on-red sm:text-[11px]">{month}</div>
      <div className="pt-2 text-3xl font-bold leading-none text-text sm:text-4xl">{day}</div>
      <div className="truncate px-1 pb-2 pt-1 text-[9px] tracking-wide text-muted sm:text-[10px]">{weekday}</div>
    </div>
  );
}

export function PlainPenGlyph() {
  return (
    <span aria-hidden="true" className="block pl-[22px] pt-[36px] text-muted">
      <LineIcon node={LINE_ART.pencil} className="h-[18px] w-[18px]" />
    </span>
  );
}

export function PlainFlyerPost({ children }: FlyerPostProps) {
  return <div className="mx-auto w-full max-w-[600px] rounded-lg border border-border bg-white p-3 shadow-md sm:p-5">{children}</div>;
}
