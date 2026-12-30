// The demo's front page: two ways into the recorded group, as one of its members or as its organizer, each
// signing in the way the app always does, with the group's fictional accounts. An address that names one of
// the two goes straight in.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, Card } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { signInMember } from '../auth/memberSignIn';
import { signInOrganizer } from '../auth/organizerSignIn';
import type { DemoFrontState } from './demoLanguage';
import type { DemoWayIn } from './DemoRoute';
import { demoRecording } from './install';

export default function DemoEntry() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { login } = useAuth();
  const enterAs = (useLocation().state as DemoFrontState | null)?.enterAs;
  const [busy, setBusy] = useState<DemoWayIn | null>(null);
  const [failed, setFailed] = useState(false);
  const recording = demoRecording();
  useEffect(() => {
    if (!recording) window.location.replace('/tutorial');
  }, [recording]);

  async function enter(as: DemoWayIn) {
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
      navigate(as === 'member' ? `/participant/${id}` : `/organizer/${id}`, { replace: enterAs !== undefined });
    } catch {
      setFailed(true);
      setBusy(null);
    }
  }

  const started = useRef(false);
  useEffect(() => {
    if (!enterAs || started.current) return;
    started.current = true;
    void enter(enterAs);
  });
  if (enterAs && recording && !failed) {
    return (
      <div>
        <h1 className="font-display text-3xl font-semibold mb-3">{t('demo.heading')}</h1>
        <p role="status" className="text-muted flex items-center gap-2">
          <span aria-hidden className="inline-block w-3 h-3 rounded-full border-2 border-border border-t-transparent animate-spin" />
          {t('demo.entering')}
        </p>
      </div>
    );
  }

  return (
    <div>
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
