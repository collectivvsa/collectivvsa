// On the demo page only: a notice at the bottom of the screen, "This part isn't in the demo.", each time the
// visitor reaches something the demo does not act out, so nothing they tap just does nothing.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NoteMark } from '../components/noteMarks';
import { DEMO_MISS_EVENT } from './missEvent';

export function DemoMissNotice() {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const onMiss = () => setShown(true);
    window.addEventListener(DEMO_MISS_EVENT, onMiss);
    return () => window.removeEventListener(DEMO_MISS_EVENT, onMiss);
  }, []);
  return (
    <div role="status" aria-live="polite" className="fixed inset-x-0 bottom-0 z-50 flex justify-center pointer-events-none px-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
      {shown && (
        <p className="pointer-events-auto m-0 flex items-center gap-3 bg-note-bg text-note-fg border-2 border-border rounded-md shadow-[3px_3px_0_var(--color-border)] pl-4 pr-2 py-2 text-sm font-semibold">
          <span>{t('errors.notInDemo')}</span>
          <button
            type="button"
            onClick={() => setShown(false)}
            aria-label={t('feed.dismissNotice')}
            title={t('feed.dismissNotice')}
            className="mark-lift bg-transparent border-none text-border cursor-pointer p-0 leading-none"
          >
            <NoteMark name="close" fill="var(--mark-quiet)" size={21} />
          </button>
        </p>
      )}
    </div>
  );
}
