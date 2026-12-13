// The organizers' controls on a strike card: mark it completed with a summary or cancel it with a reason.
// The words are sealed in the browser before they are sent, and the outcome is posted.
import { feedLeadWords, TEXT_LIMITS } from '../feed/sealedComposer';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { endVerifiedEvent } from '../../api/verifiedEvents';
import { endVerifiedEventHere, useVerifiedEvent } from '../verified/eventChannel';
import { useShowPost } from '../feed/postFocus';
import { Button } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { sealingLockedMessage } from '../feed/composerError';
import { cancelStrike, completeStrike, type EndStrikeResult } from '../../api/initiatives';
import { prependPostIfNew } from '../../api/postsCache';
import type { InitiativeSummary } from '../../api/types';

type Mode = 'cancel' | 'complete';

export function StrikeControls({
  initiativeId,
  leading,
}: {
  initiativeId: string;
  leading?: ReactNode;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  function onSuccess(result: EndStrikeResult) {
    queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
      old
        ? {
            ...old,
            status: result.status,
            strikeDate: null,
            strikeDetails: null,
            strikeDetailsSealed: false,
            checkinEnabled: false,
            checkinActive: false,
            strikeCommitmentCount: 0,
          }
        : old,
    );
    prependPostIfNew(queryClient, initiativeId, result.post);
    void queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
  }

  // A verified-only strike ends on its own route, its words sealed with the Verified chat key, and its
  // post goes to the Verified chat.
  const verified = useVerifiedEvent();
  const showPost = useShowPost();
  const mutation = useMutation({
    mutationFn: async () =>
      verified
        ? endVerifiedEvent(authFetch, initiativeId, 'strike', mode === 'cancel' ? 'cancel' : 'complete', await feedLeadWords(initiativeId, text.trim(), { kind: 'strike', outcome: mode === 'cancel' ? 'cancelled' : 'completed' }, 'verified'))
        : mode === 'cancel'
          ? cancelStrike(authFetch, initiativeId, await feedLeadWords(initiativeId, text.trim(), { kind: 'strike', outcome: 'cancelled' }))
          : completeStrike(authFetch, initiativeId, await feedLeadWords(initiativeId, text.trim(), { kind: 'strike', outcome: 'completed' })),
    onSuccess: (result) => {
      if (verified) {
        prependPostIfNew(queryClient, initiativeId, result.post, 'verified');
        endVerifiedEventHere(queryClient, initiativeId, 'strike');
        showPost?.(result.post, 'verified');
        return;
      }
      onSuccess(result as Parameters<typeof onSuccess>[0]);
      showPost?.(result.post, 'feed');
    },
    onError: (err) => {
      setError(sealingLockedMessage(t, err) ?? (err instanceof ApiError ? t('strikeControls.errorGeneric', { code: err.code }) : String(err)));
    },
  });

  return (
    <div>
      {mode === null ? (
        <div className="flex flex-wrap items-center gap-2 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:gap-2">
          <div className="sm:justify-self-start">{leading}</div>
          <Button variant="secondary" onClick={() => { setMode('complete'); setText(''); setError(''); }}>
            {t('strikeControls.completeCta')}
          </Button>
          <button
            type="button"
            onClick={() => { setMode('cancel'); setText(''); setError(''); }}
            className="font-body text-sm px-[18px] py-2.5 rounded-md border border-border text-red cursor-pointer hover:opacity-85 sm:justify-self-end"
          >
            {t('strikeControls.cancelCta')}
          </button>
        </div>
      ) : (
        <div>
          <label htmlFor="strike-end-text" className="block font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">
            {mode === 'cancel' ? t('strikeControls.cancelLabel') : t('strikeControls.completeLabel')}
          </label>
          <textarea
            id="strike-end-text"
            maxLength={TEXT_LIMITS.reason}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
            placeholder={mode === 'cancel' ? t('strikeControls.cancelPlaceholder') : t('strikeControls.completePlaceholder')}
          />
          <p className="text-muted text-[11px] mt-1 mb-3">{t('strikeControls.hint')}</p>
          {error && (
            <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
              {error}
            </div>
          )}
          <div className="flex gap-3 items-center">
            <Button
              variant={mode === 'cancel' ? 'danger' : 'primary'}
              onClick={() => { if (text.trim()) mutation.mutate(); }}
              disabled={mutation.isPending || !text.trim()}
            >
              {mutation.isPending
                ? t('strikeControls.busy')
                : mode === 'cancel'
                  ? t('strikeControls.cancelConfirm')
                  : t('strikeControls.completeConfirm')}
            </Button>
            <button
              type="button"
              onClick={() => { setMode(null); setText(''); setError(''); }}
              disabled={mutation.isPending}
              className="bg-transparent border-none text-muted text-sm cursor-pointer hover:text-text"
            >
              {t('strikeControls.back')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
