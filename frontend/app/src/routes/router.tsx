// The member app's pages and their addresses. The operator console is not among them: it is a separate
// build on its own origin.
import { lazy, type ComponentType } from 'react';
import { createBrowserRouter, type LoaderFunction, type RouteObject } from 'react-router-dom';
import App from '../App';
import Landing from './Landing';
import { RequireRole } from '../auth/RequireRole';
import { RouteError, RouteLoading } from './routeStatus';
import type { LegalDocKey } from './LegalDoc';
import { DemoRoute } from '../demo/DemoRoute';

export const importOrganizerDashboard = () => import('./OrganizerDashboard');
export const importParticipantDashboard = () => import('./ParticipantDashboard');

const OrganizerDashboard = lazy(importOrganizerDashboard);
const ParticipantDashboard = lazy(importParticipantDashboard);

const split = (path: string, load: () => Promise<{ default: ComponentType; loader?: LoaderFunction }>) => ({
  path,
  lazy: async () => {
    const { default: Component, loader } = await load();
    return loader ? { Component, loader } : { Component };
  },
  HydrateFallback: RouteLoading,
});

const legalDoc = (path: string, docKey: LegalDocKey) => ({
  path,
  lazy: async () => {
    const { default: LegalDoc } = await import('./LegalDoc');
    return { Component: () => <LegalDoc docKey={docKey} /> };
  },
  HydrateFallback: RouteLoading,
});

// The two dashboards open only through RequireRole, which checks that the session's role and group match
// the address. The other pages are public.
export const routes: RouteObject[] = [
  {
    path: '/',
    element: <App />,
    errorElement: <RouteError />,
    HydrateFallback: RouteLoading,
    children: [
      { index: true, element: <Landing /> },
      { path: 'demo', element: <DemoRoute /> },
      split('privacy', () => import('./Privacy')),
      split('what-your-employer-sees', () => import('./EmployerVisibility')),
      split('tutorial', () => import('./Tutorial')),
      split('legal', () => import('./LegalIndex')),
      legalDoc('terms', 'terms'),
      legalDoc('privacy-policy', 'privacyPolicy'),
      legalDoc('acceptable-use', 'acceptableUse'),
      legalDoc('community-standards', 'communityStandards'),
      split('open-source-licenses', () => import('./OpenSourceLicenses')),
      split('create', () => import('./CreateInitiative')),
      split('join', () => import('./JoinInitiative')),
      split('join/:code', () => import('./VerifyAndJoin')),
      split('verify/:code', () => import('./VerifyAndJoin')),
      split('v', () => import('./VouchScan')),
      split('auth/sso/callback', () => import('./SsoCallback')),
      split('organizer/login', () => import('./OrganizerLogin')),
      split('organizer/recover', () => import('./OrganizerRecover')),
      split('organizer/return', () => import('./OrganizerReturn')),
      {
        path: 'organizer/:code',
        element: <RequireRole forRole="organizer" preload={importOrganizerDashboard} />,
        children: [{ index: true, element: <OrganizerDashboard /> }],
      },
      split('participant/login', () => import('./ParticipantLogin')),
      split('participant/login/:code', () => import('./ParticipantLogin')),
      split('participant/recover', () => import('./ParticipantRecover')),
      {
        path: 'participant/:code',
        element: <RequireRole forRole="participant" preload={importParticipantDashboard} />,
        children: [{ index: true, element: <ParticipantDashboard /> }],
      },
      split('*', () => import('./NotFound')),
    ],
  },
];

export const router = createBrowserRouter(routes);
