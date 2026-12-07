import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './api/queryClient';
import './i18n/config';
import './index.css';
import './theme/theme';
import { router } from './routes/router';
import { AuthProvider } from './auth/AuthContext';
import { AnchorProvider } from './features/chat/anchorMode';
import { purgeExpiredCheckins } from './pwa/checkinQueue';

void purgeExpiredCheckins();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <AnchorProvider>
          <RouterProvider router={router} />
        </AnchorProvider>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
