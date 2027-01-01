// The rotating notes about the app's aims, on the landing page and in the dashboards' header. Fixed text
// only.
import { useEffect, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { NoteMark, type NoteMarkName } from './noteMarks';

interface NoteCopy {
  tag?: string;
  text: string;
}

const NOTE_STYLES = [
  { className: 'bg-gold text-on-gold', fill: 'var(--color-gold)' },
  { className: 'bg-teal text-bg', fill: 'var(--color-teal)' },
  { className: 'bg-surface text-text', fill: 'var(--color-surface)' },
  { className: 'bg-red text-bg', fill: 'var(--color-red)' },
  { className: 'bg-teal text-bg', fill: 'var(--color-teal)' },
  { className: 'bg-surface text-text', fill: 'var(--color-surface)' },
  { className: 'bg-teal text-bg', fill: 'var(--color-teal)' },
  { className: 'bg-red text-bg', fill: 'var(--color-red)' },
];

const NOTE_INK = { '--mark-ink': 'currentColor' } as CSSProperties;

const NOTE_MARKS: readonly NoteMarkName[] = [
  'rose',
  'eyeOff',
  'thread',
  'personHat',
  'thermometer',
  'fist',
  'tally',
  'hourglass',
  'megaphone',
];

function styleFor(i: number, total: number): (typeof NOTE_STYLES)[number] {
  const len = NOTE_STYLES.length;
  let idx = i % len;
  if (i === total - 1 && total > 1) {
    const first = NOTE_STYLES[0]!.className;
    const prev = NOTE_STYLES[(total - 2) % len]!.className;
    while (NOTE_STYLES[idx]!.className === first || NOTE_STYLES[idx]!.className === prev) {
      idx = (idx + 1) % len;
    }
  }
  return NOTE_STYLES[idx]!;
}

export function NoteStack({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const notes = t('landing.notes', { returnObjects: true }) as NoteCopy[];
  const [current, setCurrent] = useState(0);
  const [chosen, setChosen] = useState(false);

  useEffect(() => {
    if (chosen) return;
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const id = setInterval(() => setCurrent((c) => (c + 1) % notes.length), 3600);
    return () => clearInterval(id);
  }, [notes.length, chosen]);

  if (compact) {
    return (
      <div className="relative h-[76px] w-full max-w-[300px]">
        {notes.map((n, i) => {
          const style = styleFor(i, notes.length);
          const mark = NOTE_MARKS[i];
          return (
            <div
              key={i}
              aria-hidden={i !== current}
              className={`absolute inset-x-0 top-0 flex h-[72px] items-center gap-2 overflow-hidden px-3 py-2 border-2 border-border rounded-[3px] shadow-[3px_3px_0_var(--color-border)] font-display font-bold text-[12px] leading-tight transition-all duration-500 ${style.className} ${i === current ? 'opacity-100 rotate-[-1.5deg] scale-100' : 'opacity-0 scale-95 pointer-events-none'}`}
              style={{ ...NOTE_INK, zIndex: i === current ? 10 : 1 }}
            >
              <div className="min-w-0 flex-1">
                {n.tag && (
                  <span className="block font-mono font-medium text-[8px] uppercase tracking-wide opacity-70 mb-1">
                    {n.tag}
                  </span>
                )}
                <span className="line-clamp-2">{n.text}</span>
              </div>
              {mark && <NoteMark name={mark} fill={style.fill} className="shrink-0" />}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div>
      <div className="relative grid">
        {notes.map((n, i) => {
          const style = styleFor(i, notes.length);
          const mark = NOTE_MARKS[i];
          return (
            <div
              key={i}
              aria-hidden={i !== current}
              className={`relative col-start-1 row-start-1 min-h-[210px] p-6 border-2 border-border rounded-[4px] shadow-[7px_7px_0_var(--color-border)] font-display font-bold text-[21px] leading-snug transition-all duration-500 ${style.className} ${i === current ? 'opacity-100 rotate-[-1.5deg] scale-100' : 'opacity-0 scale-95 pointer-events-none'}`}
              style={{ ...NOTE_INK, zIndex: i === current ? 10 : 1 }}
            >
              {mark && <NoteMark name={mark} fill={style.fill} className="absolute top-5 right-5" />}
              <div className={mark ? 'pr-14' : undefined}>
                {n.tag && (
                  <span className="block font-mono font-medium text-[11px] uppercase tracking-wide opacity-70 mb-3.5">
                    {n.tag}
                  </span>
                )}
                {n.text}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex justify-center mt-6">
        {notes.map((_, i) => (
          <button
            key={i}
            type="button"
            aria-label={t('landing.showNote', { n: i + 1 })}
            aria-current={i === current}
            onClick={() => {
              setCurrent(i);
              setChosen(true);
            }}
            className="w-6 h-6 grid place-items-center bg-transparent border-0 p-0 cursor-pointer"
          >
            <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-full border-2 border-border ${i === current ? 'bg-border' : 'bg-transparent'}`} />
          </button>
        ))}
      </div>
    </div>
  );
}
