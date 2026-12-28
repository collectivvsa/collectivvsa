// Asks a signed-in member or organizer to accept the policies again when the version in force changes. It
// sends the version, the language and a digest of the texts this app shows.
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../auth/AuthContext';
import { acceptPolicy, getSelf } from '../../api/participants';
import { usePolicyGate } from '../../api/usePolicyVersion';
import { ApiError, describeError } from '../../api/client';
import { reloadForUpdate } from '../../pwa/updateStore';
import { warmPolicies } from '../../routes/readOver';
import { ReadOverLink } from '../../components/ReadOverLink';
import { Button } from '../../components/ui';
import { Dialog } from '../../components/ui/Dialog';

export function PolicyReacceptanceGate() {
  const { t } = useTranslation();
  const { authFetch, session } = useAuth();
  const queryClient = useQueryClient();
  // Not now closes it for this visit only. It records nothing and is not stored.
  const [dismissed, setDismissed] = useState(false);

  const selfQuery = useQuery({ queryKey: ['participant-self'], queryFn: () => getSelf(authFetch) });

  const { displayedTextSha256, displayedLanguage, assentReady } = usePolicyGate();

  const accept = useMutation({
    mutationFn: (version: string) => acceptPolicy(authFetch, version, displayedTextSha256, displayedLanguage),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['participant-self'] }),
  });

  const policy = selfQuery.data?.policy;
  const asking = policy?.mustAccept === true && !dismissed;
  useEffect(() => {
    if (asking) warmPolicies();
  }, [asking]);
  if (!asking) return null;

  // When the server refuses because the texts shown are not the ones in force, the only offer is to
  // reload.
  const staleBundle = accept.error instanceof ApiError && accept.error.code === 'policy_version_mismatch';

  const isOrganizer = session?.role === 'organizer';

  return (
    <Dialog open onClose={() => setDismissed(true)} maxWidthClass="max-w-lg">
      <h2 className="font-display text-xl mb-3">{t('policyReacceptance.title')}</h2>
      <p className="text-sm mb-3">{t('policyReacceptance.body')}</p>
      <p className="text-sm mb-4">
        <ReadOverLink className="underline" to="/terms">
          {t('policyReacceptance.readThem')}
        </ReadOverLink>
      </p>
      {accept.isError && (
        <p className="text-danger-fg text-sm mb-3" role="alert">
          {staleBundle
            ? t('policyReacceptance.staleBundle')
            : describeError(t, accept.error, 'policyReacceptance.errorGeneric')}
        </p>
      )}
      <div className="flex items-center gap-3 flex-wrap">
        {staleBundle ? (
          <Button onClick={reloadForUpdate}>{t('policyReacceptance.reloadCta')}</Button>
        ) : (
          <Button onClick={() => accept.mutate(policy.current)} disabled={accept.isPending || !assentReady}>
            {accept.isPending ? t('policyReacceptance.acceptCtaBusy') : t('policyReacceptance.accept')}
          </Button>
        )}
        <Button variant="secondary" onClick={() => setDismissed(true)}>
          {t('policyReacceptance.notNow')}
        </Button>
      </div>
      <p className="text-muted text-xs mt-4">
        {t(isOrganizer ? 'policyReacceptance.ifYouDoNotAgreeOrganizer' : 'policyReacceptance.ifYouDoNotAgree')}
      </p>
      <p className="text-muted text-xs mt-2">{t('policyReacceptance.askUs')}</p>
    </Dialog>
  );
}
