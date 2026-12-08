// The header's sign-in menu for visitors who are not signed in: links to the organizer's and the member's
// sign-in pages.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Mark } from './marks';

export function SignInMenu() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const itemClass = 'block px-3.5 py-2.5 text-[13px] text-text hover:bg-gold/15 cursor-pointer';

  return (
    <div ref={ref} className="relative w-full">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('nav.signIn')}
        title={t('nav.signIn')}
        className="mark-lift flex w-full items-center justify-center gap-1 border-0 bg-transparent p-0 cursor-pointer"
      >
        <Mark name="login" className="h-[30px] w-auto" />
        <Mark name={open ? 'chevronUp' : 'chevronDown'} className="h-[12px] w-auto" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={t('nav.signIn')}
          className="absolute right-0 mt-2 z-30 w-max min-w-[210px] bg-surface border-2 border-border rounded-md shadow-lg overflow-hidden"
        >
          <Link to="/organizer/login" role="menuitem" onClick={() => setOpen(false)} className={`${itemClass} border-b-2 border-border`}>
            {t('nav.signInOrganizer')}
          </Link>
          <Link to="/participant/login" role="menuitem" onClick={() => setOpen(false)} className={itemClass}>
            {t('nav.signInParticipant')}
          </Link>
        </div>
      )}
    </div>
  );
}
