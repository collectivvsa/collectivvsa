// A one-time line above the anchor saying what it is for. Once the anchor is used or the line put away,
// this device does not show it again.
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { NoteMark } from '../../components/noteMarks';
import { useAnchor } from './anchorMode';

export function AnchorHint() {
  const { t } = useTranslation();
  const { anchorTaught, dismissAnchorHint } = useAnchor();

  if (anchorTaught) return null;

  return (
    <div className="relative flex items-end gap-2 rounded-md border border-gold/40 bg-note-bg px-3 py-2 pr-8 text-note-fg text-[12px] leading-snug">
      <Mark name="arrowDown" className="h-6 w-auto shrink-0" fill="var(--color-gold)" />
      <p>{t('chat.anchor.hint')}</p>
      <button
        type="button"
        onClick={dismissAnchorHint}
        aria-label={t('chat.anchor.hintDismiss')}
        title={t('chat.anchor.hintDismiss')}
        className="mark-lift absolute top-1.5 right-1.5 cursor-pointer border-none bg-transparent p-0 leading-none text-border"
      >
        <NoteMark name="close" size={21} className="mark-lit" fill="var(--mark-paper)" shadow="var(--mark-shadow)" />
      </button>
    </div>
  );
}
