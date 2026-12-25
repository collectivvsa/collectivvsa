// The thin bar over every screen of the demo, its front page included: it says the group is made up and
// nothing is kept, and offers to leave for the real site. Once inside, it names the day the group is shown
// as and offers to start over.
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { getLanguage } from '../i18n/language';
import { formatDate } from '../i18n/dates';
import { DEMO_FRONT_PATH, demoPageIn, type DemoRouterView } from './demoLanguage';
import { demoRecording } from './install';

export type DemoBarRouter = DemoRouterView;

export function DemoBar({ router }: { router: DemoBarRouter }) {
  const { t } = useTranslation();
  const pathname = useSyncExternalStore(
    (listener) => router.subscribe(listener),
    () => router.state.location.pathname,
  );
  const inside = pathname !== DEMO_FRONT_PATH;
  const recordedOn = demoRecording()?.capturedAt;
  const asOf = inside && recordedOn ? ` ${t('demo.asOf', { date: formatDate(recordedOn, { year: 'numeric', month: 'long', day: 'numeric' }) })}` : '';
  const startsOver = inside ? ` ${t('demo.reloadNote')}` : '';
  return (
    <div className="bg-note-bg text-note-fg border-b-2 border-border font-mono text-[12px]">
      <div className="max-w-3xl mx-auto px-4 py-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <p className="m-0 basis-full sm:basis-auto sm:flex-1 min-w-0">{t('demo.bar')}{startsOver}{asOf}</p>
        {inside && (
          <button
            type="button"
            onClick={() => window.location.replace(demoPageIn(getLanguage()))}
            className="bg-transparent border-0 p-0 font-mono text-[12px] text-current underline underline-offset-2 cursor-pointer"
          >
            {t('demo.startOver')}
          </button>
        )}
        <a href="/" className="text-current underline underline-offset-2">
          {t('demo.leave')}
        </a>
      </div>
    </div>
  );
}
