// The tab strip and the tab panels of the dashboards. Purely visual.
import { useRef } from 'react';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { NoteMark, type NoteMarkName } from '../noteMarks';
import { tabId, tabPanelId } from './tabIds';

export { tabId, tabPanelId };

interface TabsProps<T extends string> {
  tab: T;
  onChange: (tab: T) => void;
  tabs: [T, string][];
  variant?: 'primary' | 'secondary';
  'aria-label'?: string;
  className?: string;
  sublabels?: Partial<Record<T, string>>;
  badges?: Partial<Record<T, number>>;
  marks?: Partial<
    Record<
      T,
      {
        name: NoteMarkName;
        side: 'left' | 'right';
        size?: number;
      }
    >
  >;
  dimmed?: readonly T[];
  narrowStack?: boolean;
}

export const NARROW_MARK = 26;

function TitleRow({ on, children }: { on: boolean; children: ReactNode }) {
  if (!on) return <>{children}</>;
  return <span className="max-sm:flex max-sm:items-center max-sm:justify-center max-sm:gap-1.5 sm:contents">{children}</span>;
}

function TabBadge({ count }: { count: number }) {
  const { t } = useTranslation();
  return (
    <span
      aria-label={t('common.unread', { count })}
      className="ml-1 inline-flex min-w-[16px] items-center justify-center rounded-full bg-red px-[3px] text-[11px] font-bold leading-[18px] text-white"
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

function markRestBg(variant: 'primary' | 'secondary'): string {
  return variant === 'secondary' ? 'var(--color-surface)' : 'var(--nav-bg)';
}

function narrowStackClass(narrowMark: 'left' | 'right' | null): string {
  if (!narrowMark) return '';
  return ` max-sm:px-2 ${narrowMark === 'left' ? 'sm:pl-[var(--tab-mark-reserve)]' : 'sm:pr-[var(--tab-mark-reserve)]'}`;
}

function tabButtonClass(active: boolean, variant: 'primary' | 'secondary', narrowMark: 'left' | 'right' | null = null, dimmed = false): string {
  const grayed = dimmed && !active ? ' opacity-50 grayscale' : '';
  if (variant === 'secondary') {
    return `relative flex-1 text-center font-body text-[13px] font-semibold px-3 py-1 rounded-[1px] whitespace-nowrap cursor-pointer transition-colors ${
      active ? 'bg-gold text-on-gold' : 'text-text hover:bg-gold/10'
    }${narrowStackClass(narrowMark)}${grayed}`;
  }
  return `relative flex-1 text-center font-body text-[14px] md:text-[15px] font-semibold px-1 md:px-2 py-2 rounded-sm whitespace-normal md:whitespace-nowrap cursor-pointer transition-colors ${
    active ? 'bg-gold text-on-gold' : 'text-[var(--nav-fg)] hover:bg-white/10'
  }${narrowStackClass(narrowMark)}${grayed}`;
}

function mobileColumns(count: number): number {
  if (count <= 4) return Math.max(1, count);
  return Math.min(4, Math.ceil(count / 2));
}

export function Tabs<T extends string>({ tab, onChange, tabs, variant = 'primary', 'aria-label': ariaLabel, badges, sublabels, marks, className = '', narrowStack = false, dimmed }: TabsProps<T>) {
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  function focusAndSelect(key: T) {
    onChange(key);
    buttonRefs.current[key]?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;

    if (nextIndex !== null) {
      event.preventDefault();
      focusAndSelect(tabs[nextIndex][0]);
    }
  }

  return (
    <div
      style={variant === 'primary' ? { gridTemplateColumns: `repeat(${mobileColumns(tabs.length)}, minmax(0, 1fr))` } : undefined}
      className={`${
        variant === 'secondary'
          ? 'flex w-full flex-wrap items-stretch gap-1 border-2 border-border bg-surface p-1'
          : 'grid w-full items-stretch gap-0.5 bg-[var(--nav-bg)] p-1 md:flex md:flex-wrap'
      } ${
        className ||
        (variant === 'secondary'
          ? 'mb-4 rounded-sm shadow-[2px_2px_0_var(--color-border)]'
          : 'mb-6 rounded-md shadow-[3px_3px_0_var(--color-border)]')
      }`}
      role="tablist"
      aria-label={ariaLabel}
    >
      {tabs.map(([key, label], index) => (
        <button
          key={key}
          ref={(el) => {
            buttonRefs.current[key] = el;
          }}
          id={tabId(key)}
          type="button"
          role="tab"
          aria-selected={tab === key}
          aria-controls={tabPanelId(key)}
          tabIndex={tab === key ? 0 : -1}
          onClick={() => focusAndSelect(key)}
          onKeyDown={(event) => handleKeyDown(event, index)}
          className={tabButtonClass(tab === key, variant, narrowStack && marks?.[key] ? marks[key]!.side : null, dimmed?.includes(key))}
          style={
            marks?.[key]
              ? narrowStack
                ? ({ '--tab-mark-reserve': `${(marks[key]!.size ?? 40) + 16}px` } as CSSProperties)
                : { [marks[key]!.side === 'left' ? 'paddingLeft' : 'paddingRight']: (marks[key]!.size ?? 40) + 16 }
              : undefined
          }
        >
          <TitleRow on={narrowStack && marks?.[key] !== undefined}>
          {marks?.[key] && (
            <NoteMark
              name={marks[key]!.name}
              fill={tab === key ? 'var(--color-gold)' : markRestBg(variant)}
              size={marks[key]!.size ?? 40}
              className={
                narrowStack
                  ? `pointer-events-none shrink-0 max-sm:h-[var(--narrow-mark)] max-sm:w-[var(--narrow-mark)] sm:absolute sm:inset-y-0 sm:my-auto ${
                      marks[key]!.side === 'left' ? 'sm:left-2' : 'max-sm:order-last sm:right-2'
                    }`
                  : `pointer-events-none absolute inset-y-0 my-auto ${marks[key]!.side === 'left' ? 'left-2' : 'right-2'}`
              }
              style={narrowStack ? ({ '--narrow-mark': `${NARROW_MARK}px` } as CSSProperties) : undefined}
            />
          )}
          {label}
          {(badges?.[key] ?? 0) > 0 && <TabBadge count={badges![key]!} />}
          </TitleRow>
          {sublabels?.[key] && (
            <span className="mt-1 block whitespace-normal font-body text-[11px] font-normal leading-snug opacity-75">
              {sublabels[key]}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

export function TabPanel({
  tabKey,
  children,
  hidden = false,
}: {
  tabKey: string;
  children: ReactNode;
  hidden?: boolean;
}) {
  return (
    <div id={tabPanelId(tabKey)} role="tabpanel" aria-labelledby={tabId(tabKey)} tabIndex={0} hidden={hidden}>
      {children}
    </div>
  );
}
