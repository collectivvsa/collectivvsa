// The demo's front page: two ways into the recorded group, as one of its members or as its organizer, each
// signing in the way the app always does, with the group's fictional accounts.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Button, Card } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { signInMember } from '../auth/memberSignIn';
import { signInOrganizer } from '../auth/organizerSignIn';
import { demoRecording } from './install';

export default function DemoEntry() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { login } = useAuth();
  const [busy, setBusy] = useState<'member' | 'organizer' | null>(null);
  const [failed, setFailed] = useState(false);
  const recording = demoRecording();
  useEffect(() => {
    if (!recording) window.location.replace('/tutorial');
  }, [recording]);

  async function enter(as: 'member' | 'organizer') {
    if (!recording || busy) return;
    setBusy(as);
    setFailed(false);
    try {
      const id = recording.initiativeId;
      const signedIn =
        as === 'member'
          ? await signInMember({ initiativeId: id, username: recording.member.username, password: recording.member.password })
          : await signInOrganizer({ initiativeId: id, organizerKey: recording.organizer.key });
      login({ role: as === 'member' ? 'participant' : 'organizer', initiativeId: id, accessToken: signedIn.result.accessToken });
      try {
        await signedIn.holdKeys();
      } catch {
      }
      navigate(as === 'member' ? `/participant/${id}` : `/organizer/${id}`);
    } catch {
      setFailed(true);
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="font-display text-3xl font-semibold mb-3">{t('demo.heading')}</h1>
      <p className="text-muted mb-6">{t('demo.intro')}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <h2 className="font-display text-lg font-semibold mb-1">{t('demo.asOrganizer')}</h2>
          <p className="text-muted text-[13px] mb-4">{t('demo.asOrganizerBody')}</p>
          <Button onClick={() => void enter('organizer')} disabled={!recording || busy !== null}>
            {busy === 'organizer' ? t('demo.entering') : t('demo.enter')}
          </Button>
        </Card>
        <Card>
          <h2 className="font-display text-lg font-semibold mb-1">{t('demo.asMember')}</h2>
          <p className="text-muted text-[13px] mb-4">{t('demo.asMemberBody')}</p>
          <Button onClick={() => void enter('member')} disabled={!recording || busy !== null}>
            {busy === 'member' ? t('demo.entering') : t('demo.enter')}
          </Button>
        </Card>
      </div>
      {failed && (
        <p role="alert" className="text-danger-fg mt-4">
          {t('demo.error')}
        </p>
      )}
    </div>
  );
}
