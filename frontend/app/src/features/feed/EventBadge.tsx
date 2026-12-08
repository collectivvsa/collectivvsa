// The badge on a feed post recording that a strike, meeting or structure test was cancelled or completed.
// Visual only.
import { useTranslation } from 'react-i18next';
import { NoteMark } from '../../components/noteMarks';

export function EventBadge({ kind, event }: { kind: 'strike' | 'meeting' | 'test'; event: 'cancelled' | 'completed' }) {
  const { t } = useTranslation();
  const cancelled = event === 'cancelled';
  const cls = cancelled ? 'text-red border-red/40 bg-red/10' : 'text-green border-green/40 bg-green/10';
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-body border rounded px-1.5 py-0.5 ${cls}`}>
      <NoteMark
        name={cancelled ? 'close' : 'check'}
        className="mark-lit shrink-0"
        fill={cancelled ? 'var(--color-red)' : 'var(--color-green)'}
        shadow="var(--mark-shadow)"
        size={cancelled ? 21 : 16}
      />
      {t(`${kind}Event.${event}`)}
    </span>
  );
}
