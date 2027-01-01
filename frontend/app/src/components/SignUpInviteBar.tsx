// A bar at the bottom of the long privacy and employer pages, with links to start or join a group. It can
// be folded away and keeps nothing. It is left out when the page is read on top of a form.
import { useContext, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Mark } from './marks';
import { ButtonRow, heroButton } from './ui';
import { InReadOver } from '../routes/inReadOver';

export const PHONE_QUERY = '(max-width: 639px), (max-height: 500px)';

function startsFolded(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;
}

export function SignUpInviteBar({
  heading,
  startLabel,
  joinLabel,
}: {
  heading: string;
  startLabel: string;
  joinLabel: string;
}) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(startsFolded);
  const ctasId = useId();
  const label = collapsed ? t('common.showOptions') : t('common.hideOptions');
  if (useContext(InReadOver)) return null;

  return (
    <div
      className={
        collapsed
          ? 'sticky bottom-2 z-30 mt-12 ml-auto flex w-fit items-center rounded-[4px] border-2 border-border bg-note-bg py-2 pl-3 pr-10 shadow-[3px_3px_0_var(--color-border)]'
          : 'sticky bottom-2 z-30 mt-12 flex flex-wrap items-center justify-between gap-x-4 gap-y-3.5 rounded-[4px] border-2 border-border bg-note-bg py-4 pl-5 pr-12 shadow-[6px_6px_0_var(--color-border)]'
      }
    >
      <p className={`font-display font-bold ${collapsed ? 'text-[15px]' : 'text-[17px]'}`}>{heading}</p>
      <ButtonRow id={ctasId} hidden={collapsed} className="gap-3.5 text-center">
        <Link to="/create" className={`${heroButton} bg-gold text-on-gold`}>
          {startLabel}
        </Link>
        <Link to="/join" className={`${heroButton} bg-bg text-text`}>
          {joinLabel}
        </Link>
      </ButtonRow>
      <button
        type="button"
        onClick={() => setCollapsed((prev) => !prev)}
        aria-expanded={!collapsed}
        aria-controls={ctasId}
        aria-label={label}
        title={label}
        className="mark-lift absolute right-0.5 top-0.5 flex h-9 w-9 cursor-pointer items-center justify-center border-0 bg-transparent p-0"
      >
        <Mark
          name={collapsed ? 'chevronUp' : 'chevronDown'}
          className="h-[15px] w-auto"
          fill="var(--mark-quiet)"
        />
      </button>
    </div>
  );
}
