// The plain theme's Data tab pieces: the row of section tabs, the open section, and the two key icons.
import { useRef, type KeyboardEvent } from 'react';
import type { FolderDrawerProps, KeyGlyphProps, OpenFolderProps } from '../../art';
import { tabId, tabPanelId } from '../../../components/ui/tabIds';
import { LINE_ART } from '../icons';
import { LineIcon } from '../LineMark';

const COLORS = ['var(--color-gold)', 'var(--color-teal)', 'var(--color-red)', 'var(--color-green)', 'var(--color-olive)', 'var(--color-gold-dim)'];

export function plainFolderColor(index: number): string {
  return COLORS[((index % COLORS.length) + COLORS.length) % COLORS.length]!;
}

export function PlainFolderDrawer({ tab, onChange, tabs, 'aria-label': ariaLabel, onKeyholeClick, keyholeLabel, keyholeActive = false }: FolderDrawerProps) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  function select(key: string) {
    onChange(key);
    refs.current[key]?.focus();
  }
  function onKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next !== null) {
      event.preventDefault();
      select(tabs[next]![0]);
    }
  }
  return (
    <div className="mb-4 flex flex-wrap items-start gap-2">
      <div role="tablist" aria-label={ariaLabel} className="flex min-w-0 flex-1 flex-wrap gap-1.5">
        {tabs.map(([key, label], i) => {
          const active = key === tab;
          const on = active && !keyholeActive;
          return (
            <button
              key={key}
              ref={(el) => {
                refs.current[key] = el;
              }}
              type="button"
              id={tabId(key)}
              role="tab"
              aria-selected={on}
              aria-controls={tabPanelId(key)}
              tabIndex={active ? 0 : -1}
              onClick={() => select(key)}
              onKeyDown={(e) => onKey(e, i)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm cursor-pointer ${
                on ? 'border-gold bg-gold/10 font-semibold text-text' : 'border-border bg-surface text-muted hover:text-text'
              }`}
            >
              <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: plainFolderColor(i) }} />
              {label}
            </button>
          );
        })}
      </div>
      {onKeyholeClick && (
        <button
          type="button"
          aria-label={keyholeLabel}
          title={keyholeLabel}
          aria-pressed={keyholeActive}
          onClick={onKeyholeClick}
          className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border cursor-pointer ${
            keyholeActive ? 'border-gold bg-gold/10 text-gold' : 'border-border bg-surface text-muted hover:text-text'
          }`}
        >
          <LineIcon node={LINE_ART.key1} className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

export function PlainOpenFolder({ color, title, children }: OpenFolderProps) {
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-sm font-semibold text-text">
        <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />
        {title}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function PlainKeyGlyph({ keyNum, fill, className = 'h-9 w-9' }: KeyGlyphProps) {
  return (
    <span aria-hidden="true" className={`inline-grid place-items-center ${className}`} style={{ color: fill }}>
      <LineIcon node={keyNum === 1 ? LINE_ART.key1 : LINE_ART.key2} className="h-3/4 w-3/4" />
    </span>
  );
}
