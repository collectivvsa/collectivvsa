// The frame of the bookmark bar above a chat, shared by the feed and the operator chat. Visual only.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export function BookmarkBarFrame({
  seeking,
  missing,
  pressedName = null,
  children,
}: {
  seeking?: boolean;
  missing?: boolean;
  pressedName?: string | null;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <nav
      aria-label={t('bookmarks.barLabel')}
      data-bookmark-bar=""
      className="relative z-10 -mb-[41.5px] grid grid-cols-2 gap-4"
    >
      {children}
      <div aria-hidden className="pointer-events-none absolute left-1/2 top-0 bottom-[29.5px] w-0.5 -translate-x-1/2 bg-border" />
      {(pressedName || seeking || missing) && (
        <p
          role="status"
          className={`pointer-events-none absolute -top-5 left-0 right-0 truncate px-2 text-center text-[11px] ${
            pressedName ? 'font-semibold text-text' : missing ? 'text-red' : 'text-muted'
          }`}
        >
          {pressedName ? pressedName : seeking ? t('bookmarks.seeking') : t('bookmarks.missing')}
        </p>
      )}
    </nav>
  );
}
