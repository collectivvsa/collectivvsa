// The demo page's entry point (collectivvsa.com/demo): it keeps the page's storage in memory, starts the
// recorded group for the visitor's language, then mounts the same app as the member page, at /demo.
import './demo/isolate';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './api/queryClient';
import './i18n/config';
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
import { DEMO_FRONT_PATH, followLanguage, takeLanguageFromAddress } from './demo/demoLanguage';

installNotInDemoMessage();

const router = createMemoryRouter(routes, { initialEntries: [DEMO_FRONT_PATH] });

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

takeLanguageFromAddress();
showTimesIn('UTC');
const loaded = getLanguage();
void installDemo(loaded).finally(() => {
  draw();
  followLanguage(router, loaded);
});
