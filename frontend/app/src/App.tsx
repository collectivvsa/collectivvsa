// The member app's frame around every screen: the header, the warning that offline data was not fully
// cleared at sign-out, the page itself, one bottom bar for either the update notice or the install
// offer, and a reading page opened on top of a form.
import { Outlet } from 'react-router-dom';
import { Header } from './components/Header';
import { InstallPrompt } from './pwa/InstallPrompt';
import { UpdateNotice } from './pwa/UpdateNotice';
import { useUpdateReady } from './pwa/updateStore';
import { OfflineDataNotice } from './pwa/OfflineDataNotice';
import { NavigationPending } from './routes/routeStatus';
import { usePageName } from './routes/usePageName';
import { ReadOverLayer } from './routes/ReadOverLayer';

export default function App() {
  const updateReady = useUpdateReady();
  usePageName();
  return (
    <div className="min-h-screen">
      <div className="max-w-3xl mx-auto px-4 py-8 md:py-12">
        <Header />
        <OfflineDataNotice />
        <main>
          <NavigationPending />
          <Outlet />
        </main>
      </div>
      {updateReady ? <UpdateNotice /> : <InstallPrompt />}
      <ReadOverLayer />
    </div>
  );
}
