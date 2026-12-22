// The clock beside the counts: how long until they next update, with a short explanation that opens on a
// tap, a press or a hover.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from './marks';
import { Tip } from './ui/Tip';

export function formatWait(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function NextUpdate({
  nextMarkInMs,
  onMark,
  className = '',
  extraLines = [],
}: {
  nextMarkInMs: number | null | undefined;
  onMark?: () => void;
  className?: string;
  extraLines?: string[];
}) {
  const { t } = useTranslation();
  const [deadline, setDeadline] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const fired = useRef<number | null>(null);

  useEffect(() => {
    const at = Date.now();
    setNow(at);
    setDeadline(typeof nextMarkInMs === 'number' && Number.isFinite(nextMarkInMs) && nextMarkInMs >= 0 ? at + nextMarkInMs : null);
  }, [nextMarkInMs]);

  useEffect(() => {
    if (deadline === null) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [deadline]);

  useEffect(() => {
    if (deadline === null || now < deadline || fired.current === deadline) return;
    fired.current = deadline;
    onMark?.();
  }, [now, deadline, onMark]);

  if (deadline === null) return null;
  const heading = t('countsClock.heading');
  return (
    <Tip
      trigger={
        <span className="inline-flex items-center gap-1.5">
          <Mark name="clock" className="h-4 w-auto shrink-0" />
          <span className="tabular-nums">{t('countsClock.next', { time: formatWait(deadline - now) })}</span>
        </span>
      }
      triggerLabel={heading}
      triggerClassName={`mark-lift inline-flex items-center border-0 bg-transparent p-0 cursor-pointer text-muted text-[12px] leading-snug ${className}`}
      heading={heading}
      lines={[t('counts.steps'), t('countsClock.own'), ...extraLines]}
    />
  );
}
