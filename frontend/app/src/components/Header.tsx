// The bar at the top of the app's pages: the logo, the language and light or dark switches, and the
// sign-in menu or the sign-out button.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { useTheme } from '../theme/theme';
import { NoteStack } from './NoteStack';
import { SignInMenu } from './SignInMenu';
import { LanguageToggle } from './LanguageToggle';
import { ThemeToggle } from './ThemeToggle';
import { Mark } from './marks';
import { Button, Dialog } from './ui';
import { deleteVouchesFor, waitingVouches } from '../features/vouch/tokenStore';
import { pushIsOnHere, turnPushOffHere } from '../features/push/pushHere';
import { useWordmark } from '../themes/brand';

export function Header() {
  const { t } = useTranslation();
  const { session, logout, authFetch } = useAuth();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const Wordmark = useWordmark();

  const { pathname } = useLocation();
  const onInitiativePage = /^\/(organizer|participant)\/[^/]+$/.test(pathname) && !pathname.endsWith('/login');
  const hideAuth = pathname === '/support-ads';

  const homePath = session ? `/${session.role}/${session.initiativeId}` : '/';

  const [pendingFor, setPendingFor] = useState<string | null>(null);
  const [pendingVerify, setPendingVerify] = useState(false);
  const [pushAsk, setPushAsk] = useState<'closed' | 'open' | 'busy' | 'failed'>('closed');

  // When a vouch or verification waits on this device, signing out first asks whether to keep or delete
  // it. When notifications are on in this browser, it then asks whether to turn them off. Then the session
  // ends and the data the app fetched and holds in memory is cleared.
  async function handleSignOut() {
    const waiting = session?.role === 'participant' ? await waitingVouches(session.initiativeId) : [];
    if (session && waiting.length > 0) {
      setPendingVerify(waiting.some((v) => v.kind === 'verify'));
      setPendingFor(session.initiativeId);
      return;
    }
    await askAboutPush();
  }

  async function askAboutPush() {
    if (await pushIsOnHere()) setPushAsk('open');
    else await signOut();
  }

  async function finishPushAsk(turnOff: boolean) {
    if (turnOff) {
      setPushAsk('busy');
      try {
        await turnPushOffHere(authFetch);
      } catch {
        setPushAsk('failed');
        return;
      }
    }
    setPushAsk('closed');
    await signOut();
  }

  async function finishSignOut(deleteVouch: boolean) {
    const initiativeId = pendingFor;
    setPendingFor(null);
    if (deleteVouch && initiativeId) await deleteVouchesFor(initiativeId);
    await askAboutPush();
  }

  async function signOut() {
    await logout();
    queryClient.clear();
    navigate('/');
  }

  return (
    <>
    <header className="flex items-center justify-between mb-10 border-b-2 border-border pb-2 gap-3">
      <Link
        to={homePath}
        aria-label={t('nav.home')}
        className="min-w-0 inline-flex rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
      >
        <Wordmark mode={theme} alt={t('app.name')} />
      </Link>

      {onInitiativePage && (
        <div className="hidden md:flex flex-1 justify-center px-4">
          <NoteStack compact />
        </div>
      )}

      <div className="flex w-[57px] flex-col items-center gap-[6px]">
        <LanguageToggle className="h-[30px] w-[54px]" />
        <ThemeToggle className="h-[30px] w-[54px]" />

        {!hideAuth &&
          (session ? (
            <button
              type="button"
              onClick={handleSignOut}
              aria-label={t('nav.signOut')}
              title={t('nav.signOut')}
              className="mark-lift flex w-full items-center justify-center gap-1 border-0 bg-transparent p-0 cursor-pointer"
            >
              <Mark name="logout" className="h-[30px] w-auto" />
            </button>
          ) : (
            <SignInMenu />
          ))}
      </div>
    </header>
    <Dialog open={pendingFor !== null} onClose={() => setPendingFor(null)}>
      <div className="font-display text-base font-semibold mb-2">{t(pendingVerify ? 'signOutPending.titleVerify' : 'signOutPending.titleVouch')}</div>
      <p className="text-[13px] leading-relaxed mb-4">{t(pendingVerify ? 'signOutPending.bodyVerify' : 'signOutPending.bodyVouch')}</p>
      <div className="flex flex-wrap gap-3">
        <Button onClick={() => void finishSignOut(false)} autoFocus>
          {t('signOutPending.keep')}
        </Button>
        <Button variant="secondary" onClick={() => void finishSignOut(true)}>
          {t('signOutPending.delete')}
        </Button>
        <Button variant="ghost" onClick={() => setPendingFor(null)}>
          {t('common.cancel')}
        </Button>
      </div>
    </Dialog>
    <Dialog open={pushAsk !== 'closed'} onClose={() => setPushAsk((now) => (now === 'busy' ? now : 'closed'))}>
      <div className="font-display text-base font-semibold mb-2">{t('signOutPush.title')}</div>
      <p className="text-[13px] leading-relaxed mb-4">{t('signOutPush.body')}</p>
      {pushAsk === 'failed' && <p role="alert" className="text-danger-fg text-[13px] mb-4">{t('push.errorGeneric')}</p>}
      <div className="flex flex-wrap gap-3">
        <Button onClick={() => void finishPushAsk(false)} disabled={pushAsk === 'busy'} autoFocus>
          {t('signOutPush.keep')}
        </Button>
        <Button variant="secondary" onClick={() => void finishPushAsk(true)} disabled={pushAsk === 'busy'}>
          {t('signOutPush.off')}
        </Button>
        <Button variant="ghost" onClick={() => setPushAsk('closed')} disabled={pushAsk === 'busy'}>
          {t('common.cancel')}
        </Button>
      </div>
    </Dialog>
    </>
  );
}
