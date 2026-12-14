// The organizers' form to start a structure test: the action, a date within 90 days and the target share.
// The action is sealed in the browser before it is sent. It needs a workforce estimate.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, DateTimePicker, Field, TextInput } from '../../components/ui';
import type { DateTimePickerHandle } from '../../components/ui';
import { Mark } from '../../components/marks';
import { useAuth } from '../../auth/AuthContext';
import { startMajorityTest } from '../../api/noShortcuts';
import { testActionBody, TEXT_LIMITS } from '../feed/sealedComposer';
import { startVerifiedTest } from '../../api/verifiedEvents';
import { refreshVerifiedEvents } from '../verified/eventChannel';
import { prependPostIfNew } from '../../api/postsCache';
import type { InitiativeSummary, Post } from '../../api/types';
import { useWorkforceSize } from '../workforce/useWorkforceSize';

export const MAX_TEST_ACTION = TEXT_LIMITS.action;
const MAX_HORIZON_MS = 90 * 24 * 60 * 60 * 1000;

export function MajorityTestComposer({
  initiativeId,
  composerError,
  verifiedOnly = false,
  onStarted,
}: {
  initiativeId: string;
  verifiedOnly?: boolean;
  onStarted?: (post?: Post) => void;
  composerError: (err: unknown, genericKey: string) => string;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const size = useWorkforceSize(initiativeId);
  const [action, setAction] = useState('');
  const [dateInput, setDateInput] = useState('');
  const [target, setTarget] = useState('50');
  const [error, setError] = useState('');
  const pickerRef = useRef<DateTimePickerHandle>(null);
  const id = (name: string) => (verifiedOnly ? `verified-${name}` : name);

  const mutation = useMutation({
    mutationFn: async () => {
      const params = { date: new Date(dateInput).toISOString(), targetPct: Number(target) };
      return verifiedOnly
        ? startVerifiedTest(authFetch, initiativeId, { ...params, ...(await testActionBody(initiativeId, action, { date: params.date, channel: 'verified' })) }).then(() => null)
        : startMajorityTest(authFetch, initiativeId, { ...params, ...(await testActionBody(initiativeId, action, { date: params.date })) });
    },
    onSuccess: (result) => {
      if (result === null) {
        refreshVerifiedEvents(queryClient, initiativeId);
        setAction('');
        setDateInput('');
        setTarget('50');
        pickerRef.current?.reset();
        setError('');
        onStarted?.();
        return;
      }
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
        old ? { ...old, majorityTest: result.majorityTest, testCommittedCount: 0, testTookPartCount: 0 } : old,
      );
      prependPostIfNew(queryClient, initiativeId, result.post);
      void queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
      setAction('');
      setDateInput('');
      setTarget('50');
      pickerRef.current?.reset();
      setError('');
      onStarted?.(result.post);
    },
    onError: (err) => setError(composerError(err, 'organizerFeed.errorGeneric')),
  });

  const targetValid = /^\d+$/.test(target.trim()) && Number(target) >= 1 && Number(target) <= 100;

  function submit() {
    const when = new Date(dateInput).getTime();
    if (pickerRef.current?.isIncomplete() || !dateInput || when <= Date.now() || when > Date.now() + MAX_HORIZON_MS) {
      setError(t('majorityTest.errorDate'));
      return;
    }
    setError('');
    mutation.mutate();
  }

  if (size === null) {
    return (
      <p role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md pr-4 pl-4.5 py-3 mb-1 text-[13px] flex items-start gap-2">
        <Mark name="info" className="h-6 w-auto shrink-0 mt-0.5" />
        <span>{t('majorityTest.needsWorkforce')}</span>
      </p>
    );
  }

  return (
    <>
      <Field label={t('majorityTest.actionLabel')} htmlFor={id('test-action')} labelClassName="pl-4.5">
        <TextInput
          id={id('test-action')}
          maxLength={MAX_TEST_ACTION}
          value={action}
          onChange={(e) => setAction(e.target.value)}
          placeholder={t('majorityTest.actionPlaceholder')}
        />
      </Field>
      <DateTimePicker ref={pickerRef} idPrefix={id('test-date')} legend={t('majorityTest.dateLabel')} legendClassName="pl-4.5" onChange={setDateInput} />
      <Field label={t('majorityTest.targetLabel')} htmlFor={id('test-target')} labelClassName="pl-4.5">
        <TextInput
          id={id('test-target')}
          inputMode="numeric"
          className="max-w-[8rem]"
          value={target}
          aria-invalid={!targetValid || undefined}
          onChange={(e) => setTarget(e.target.value)}
        />
      </Field>
      <p className="text-muted text-[11px] -mt-2 mb-4">{t('majorityTest.targetHint')}</p>
      {verifiedOnly && <p className="text-muted text-[11px] -mt-2 mb-4">{t('verifiedEvents.onlyHint')}</p>}
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
          {error}
        </div>
      )}
      <Button onClick={submit} disabled={mutation.isPending || !action.trim() || !targetValid}>
        {t('majorityTest.startCta')}
      </Button>
    </>
  );
}
