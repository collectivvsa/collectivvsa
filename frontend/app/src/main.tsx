// The member app's entry point. At start it deletes offline check-ins and their results older than 24
// hours, then mounts the app with the member session, unless the page is leaving for collectivvsa.com.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './api/queryClient';
import { startTranslations } from './i18n/start';
import './index.css';
import './theme/theme';
import { router } from './routes/router';
import { AuthProvider } from './auth/AuthContext';
import { AnchorProvider } from './features/chat/anchorMode';
import { purgeExpiredCheckins } from './pwa/checkinQueue';
import { leaveForOwnAddress } from './lib/ownAddress';

void purgeExpiredCheckins();

if (!leaveForOwnAddress('site')) void startTranslations().then(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <AnchorProvider>
          <RouterProvider router={router} />
        </AnchorProvider>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
));

