// Asks the organizer, who signs in with the organizer key and never types a username, to type their name
// once so their app can seal it. The name is checked here against the hash the server holds and kept in
// memory. This card writes nothing.
import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { getSealedUsername, getSelf } from '../../api/participants';
import { holdTypedName, subscribeTypedName, typedNames } from '../../crypto/typedName';
import { Button, Card } from '../../components/ui';
import { TextInput } from '../../components/ui/TextInput';
import { isHeldName } from './SealedUsernameSync';

export function OrganizerNameSealCard({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch, session } = useAuth();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const self = useQuery({ queryKey: ['participant-self'], queryFn: () => getSelf(authFetch), enabled: !!subjectId });
  const kept = useQuery({
    queryKey: ['sealed-username', initiativeId],
    queryFn: () => getSealedUsername(authFetch, initiativeId),
    enabled: !!subjectId && (self.data?.username ?? null) !== null,
  });
  const typed = useSyncExternalStore(subscribeTypedName, () => (subjectId ? typedNames(initiativeId, subjectId).length : 0));
  const [value, setValue] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [checking, setChecking] = useState(false);
  const readable = self.data?.username ?? null;
  if (!subjectId || readable === null || typed > 0) return null;

  const submit = async () => {
    const name = value.trim();
    if (!name || checking) return;
    setChecking(true);
    try {
      const served = (kept.data ?? (await kept.refetch()).data)?.hash ?? self.data?.name?.hash ?? null;
      if (await isHeldName(initiativeId, name, served, readable)) {
        setMismatch(false);
        holdTypedName(initiativeId, subjectId, name);
      } else {
        setMismatch(true);
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <Card className="mb-4" data-testid="organizer-name-seal">
      <div className="font-display text-base font-semibold mb-1">{t('organizerNameSeal.title')}</div>
      <p className="text-muted text-xs mb-3">{t('organizerNameSeal.body')}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label htmlFor="organizer-name-seal" className="font-mono text-text text-[11px] font-semibold tracking-[0.5px] uppercase block mb-1.5">
          {t('organizerNameSeal.label')}
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-64">
            <TextInput
              id="organizer-name-seal"
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setMismatch(false);
              }}
              maxLength={64}
              autoComplete="off"
            />
          </div>
          <Button type="submit" disabled={checking || value.trim() === ''}>
            {t('organizerNameSeal.cta')}
          </Button>
        </div>
      </form>
      {mismatch && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mt-3 text-sm">
          {t('organizerNameSeal.mismatch')}
        </div>
      )}
    </Card>
  );
}
