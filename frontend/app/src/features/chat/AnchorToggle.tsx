// The anchor button beside a chat's search field, which holds the chat in view while the page stays still.
// Visual only.
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { useAnchor } from './anchorMode';

export function AnchorToggle() {
  const { t } = useTranslation();
  const { anchored, setAnchored, anchorTaught } = useAnchor();

  const flashing = !anchored && !anchorTaught;

  return (
    <button
      type="button"
      aria-pressed={anchored}
      aria-label={t(anchored ? 'chat.anchor.release' : 'chat.anchor.hold')}
      title={t(anchored ? 'chat.anchor.release' : 'chat.anchor.hold')}
      onClick={() => setAnchored(!anchored)}
      className={`mark-lift inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-1 ${
        flashing ? 'anchor-flash' : ''
      }`}
    >
      <Mark name="anchor" hollow={!anchored} className="h-8 w-auto" fill={anchored ? 'var(--color-gold)' : undefined} />
    </button>
  );
}
