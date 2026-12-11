// The thin bar over every screen of the demo once a visitor is inside: it says the group is made up and
// nothing is kept, and offers to start over or to leave for the real site.
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

export interface DemoBarRouter {
  readonly state: { readonly location: { readonly pathname: string } };
  subscribe(listener: () => void): () => void;
}

export function DemoBar({ router }: { router: DemoBarRouter }) {
  const { t } = useTranslation();
  const pathname = useSyncExternalStore(
    (listener) => router.subscribe(listener),
    () => router.state.location.pathname,
  );
  if (pathname === '/demo') return null;
  return (
    <div className="bg-note-bg text-note-fg border-b-2 border-border font-mono text-[12px]">
      <div className="max-w-3xl mx-auto px-4 py-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <p className="m-0 flex-1 min-w-[14rem]">{t('demo.bar')}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="bg-transparent border-0 p-0 font-mono text-[12px] text-current underline underline-offset-2 cursor-pointer"
        >
          {t('demo.startOver')}
        </button>
        <a href="/" className="text-current underline underline-offset-2">
          {t('demo.leave')}
        </a>
      </div>
    </div>
  );
}
