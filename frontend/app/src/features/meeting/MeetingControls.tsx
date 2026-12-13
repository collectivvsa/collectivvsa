// The organizers' controls on a meeting card: mark it completed with a summary or cancel it with a reason.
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
import { cancelMeeting, completeMeeting, type EndMeetingResult } from '../../api/initiatives';
import { prependPostIfNew } from '../../api/postsCache';
import type { InitiativeSummary } from '../../api/types';

type Mode = 'cancel' | 'complete';

export function MeetingControls({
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

  function onSuccess(result: EndMeetingResult) {
    queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
      old ? { ...old, meetingDate: null, meetingDetails: null, meetingDetailsSealed: false, meetingCommitmentCount: 0 } : old,
    );
    prependPostIfNew(queryClient, initiativeId, result.post);
    void queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
  }

  // A verified-only meeting ends on its own route, its words sealed with the Verified chat key, and its
  // post goes to the Verified chat.
  const verified = useVerifiedEvent();
  const showPost = useShowPost();
  const mutation = useMutation({
    mutationFn: async () =>
      verified
        ? endVerifiedEvent(authFetch, initiativeId, 'meeting', mode === 'cancel' ? 'cancel' : 'complete', await feedLeadWords(initiativeId, text.trim(), { kind: 'meeting', outcome: mode === 'cancel' ? 'cancelled' : 'completed' }, 'verified'))
        : mode === 'cancel'
          ? cancelMeeting(authFetch, initiativeId, await feedLeadWords(initiativeId, text.trim(), { kind: 'meeting', outcome: 'cancelled' }))
          : completeMeeting(authFetch, initiativeId, await feedLeadWords(initiativeId, text.trim(), { kind: 'meeting', outcome: 'completed' })),
    onSuccess: (result) => {
      if (verified) {
        prependPostIfNew(queryClient, initiativeId, result.post, 'verified');
        endVerifiedEventHere(queryClient, initiativeId, 'meeting');
        showPost?.(result.post, 'verified');
        return;
      }
      onSuccess(result as Parameters<typeof onSuccess>[0]);
      showPost?.(result.post, 'feed');
    },
    onError: (err) => {
      setError(sealingLockedMessage(t, err) ?? (err instanceof ApiError ? t('meetingControls.errorGeneric', { code: err.code }) : String(err)));
    },
  });

  if (mode === null) {
    return (
      <div className="flex flex-wrap items-center gap-2 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:gap-2">
        <div className="sm:justify-self-start">{leading}</div>
        <Button variant="secondary" onClick={() => { setMode('complete'); setText(''); setError(''); }}>
          {t('meetingControls.completeCta')}
        </Button>
        <button
          type="button"
          onClick={() => { setMode('cancel'); setText(''); setError(''); }}
          className="font-body text-sm px-[18px] py-2.5 rounded-md border border-border text-red cursor-pointer hover:opacity-85 sm:justify-self-end"
        >
          {t('meetingControls.cancelCta')}
        </button>
      </div>
    );
  }

  return (
    <div>
      <label htmlFor="meeting-end-text" className="block font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">
        {mode === 'cancel' ? t('meetingControls.cancelLabel') : t('meetingControls.completeLabel')}
      </label>
      <textarea
        id="meeting-end-text"
        maxLength={TEXT_LIMITS.reason}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
        placeholder={mode === 'cancel' ? t('meetingControls.cancelPlaceholder') : t('meetingControls.completePlaceholder')}
      />
      <p className="text-muted text-[11px] mt-1 mb-3">{t('meetingControls.hint')}</p>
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
            ? t('meetingControls.busy')
            : mode === 'cancel'
              ? t('meetingControls.cancelConfirm')
              : t('meetingControls.completeConfirm')}
        </Button>
        <button
          type="button"
          onClick={() => { setMode(null); setText(''); setError(''); }}
          disabled={mutation.isPending}
          className="bg-transparent border-none text-muted text-sm cursor-pointer hover:text-text"
        >
          {t('meetingControls.back')}
        </button>
      </div>
    </div>
  );
}
