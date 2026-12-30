// The /demo route. On the demo page it shows the two ways into the recorded group, or goes straight in by the
// one its address names (/demo?as=member); inside the app it loads the demo page itself, so the demo never
// runs in the same page as a real session.
import { lazy, Suspense, useEffect } from 'react';
import { isDemo } from './flag';
import { RouteLoading } from '../routes/routeStatus';

const DemoEntry = lazy(() => import('./DemoEntry'));

export const DEMO_PAGE = import.meta.env.DEV ? '/demo.html' : '/demo';

export type DemoWayIn = 'organizer' | 'member';

export const demoPageAs = (as: DemoWayIn): string => `${DEMO_PAGE}?as=${as}`;

function LoadDemoPage() {
  useEffect(() => {
    window.location.assign(DEMO_PAGE + window.location.search);
  }, []);
  return <RouteLoading />;
}

export function DemoRoute() {
  if (!isDemo()) return <LoadDemoPage />;
  return (
    <Suspense fallback={<RouteLoading />}>
      <DemoEntry />
    </Suspense>
  );
}
