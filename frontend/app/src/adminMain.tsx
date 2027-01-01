// The operator console's entry point, for the console's own web address. It mounts only the console page,
// with no member screens and no member session: the console has its own sign-in. Opened at the hosting
// provider's address, it leaves for the console's own.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './api/queryClient';
import { startTranslations } from './i18n/start';
import { alsoLoad } from './i18n/loadCopy';
import { CONSOLE_COPY } from './admin/consoleCopy';
import './index.css';
import './theme/theme';
import AdminPage from './admin/AdminPage';
import { AnchorProvider } from './features/chat/anchorMode';
import { leaveForOwnAddress } from './lib/ownAddress';

const router = createBrowserRouter([
  { path: '*', element: <AdminPage /> },
]);

alsoLoad(CONSOLE_COPY);
if (!leaveForOwnAddress('console')) void startTranslations().then(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AnchorProvider>
        <RouterProvider router={router} />
      </AnchorProvider>
    </QueryClientProvider>
  </StrictMode>,
));
