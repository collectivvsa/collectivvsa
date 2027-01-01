// The demo page's entry point (collectivvsa.com/demo): it keeps the page's storage in memory, starts the
// recorded group for the visitor's language, then mounts the same app as the member page, at /demo. Opened
// at the hosting provider's address, it leaves for collectivvsa.com/demo.
import './demo/isolate';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './api/queryClient';
import { startTranslations } from './i18n/start';
import './index.css';
import './theme/theme';
import { routes } from './routes/router';
import { AuthProvider } from './auth/AuthContext';
import { AnchorProvider } from './features/chat/anchorMode';
import { getLanguage } from './i18n/language';
import { showTimesIn } from './i18n/dates';
import { installDemo } from './demo/install';
import { DemoBar } from './demo/DemoBar';
import { DemoMissNotice } from './demo/DemoMissNotice';
import { installNotInDemoMessage } from './demo/notInDemoMessage';
import { leaveForOwnAddress } from './lib/ownAddress';
import { DEMO_FRONT_PATH, followLanguage, takeLanguageFromAddress, wayInFromAddress, type DemoFrontState } from './demo/demoLanguage';

const front: DemoFrontState = { enterAs: wayInFromAddress() };
const router = createMemoryRouter(routes, { initialEntries: [{ pathname: DEMO_FRONT_PATH, state: front }] });

const draw = () =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AnchorProvider>
            <DemoBar router={router} />
            <DemoMissNotice />
            <RouterProvider router={router} />
          </AnchorProvider>
        </AuthProvider>
      </QueryClientProvider>
    </StrictMode>,
  );

void (async () => {
  if (leaveForOwnAddress('site')) return;
  await takeLanguageFromAddress();
  await startTranslations({ also: ['en'] });
  installNotInDemoMessage();
  showTimesIn('UTC');
  const loaded = getLanguage();
  await installDemo(loaded).catch(() => undefined);
  draw();
  followLanguage(router, loaded);
})();
