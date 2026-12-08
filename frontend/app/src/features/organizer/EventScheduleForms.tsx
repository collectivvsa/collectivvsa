// The forms the organizers use to schedule a strike or a meeting, for the whole group or, from the
// verified chat, for its readers only.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mark } from '../../components/marks';
import { Button, DateTimePicker, Field, TimePicker } from '../../components/ui';
import type { DateTimePickerHandle, TimePickerHandle } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { scheduleMeeting, scheduleStrike } from '../../api/initiatives';
import { eventDetailsBody, TEXT_LIMITS } from '../feed/sealedComposer';
import { getVerifiedEvents, scheduleVerifiedMeeting, scheduleVerifiedStrike, verifiedEventsKey } from '../../api/verifiedEvents';
import type { InitiativeSummary } from '../../api/types';
import { refreshVerifiedEvents } from '../verified/eventChannel';
import { postedCodeWillChange } from '../strike/postedCode';
import { formatDateTime } from '../../i18n/dates';

export const MAX_EVENT_HORIZON_MS = 90 * 24 * 60 * 60 * 1000;

type ComposerError = (err: unknown, genericKey: string) => string;

function useVerifiedSlot(initiativeId: string, verifiedOnly: boolean) {
  const { authFetch } = useAuth();
  const { data } = useQuery({
    queryKey: verifiedEventsKey(initiativeId),
    queryFn: () => getVerifiedEvents(authFetch, initiativeId),
    enabled: verifiedOnly,
  });
  return verifiedOnly ? (data ?? null) : null;
}

const detailsClass =
  'font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical';

function ErrorBox({ text }: { text: string }) {
  return text ? (
    <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
      {text}
    </div>
  ) : null;
}

// Scheduling a strike sends its start, an optional end on the same day, and the details sealed in this
// browser: with the group key for the group's strike, with the verified chat's key for a verified-only
// one. Empty details are not sent.
export function StrikeScheduleForm({
  initiativeId,
  verifiedOnly = false,
  strikeDate = null,
  checkinActive = false,
  hasExistingUnion = false,
  composerError,
  onScheduled,
}: {
  initiativeId: string;
  verifiedOnly?: boolean;
  strikeDate?: string | null;
  checkinActive?: boolean;
  hasExistingUnion?: boolean;
  composerError: ComposerError;
  onScheduled?: () => void;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const slot = useVerifiedSlot(initiativeId, verifiedOnly);
  const currentDate = verifiedOnly ? (slot?.strike?.at ?? null) : strikeDate;
  const currentCheckin = verifiedOnly ? (slot?.strike?.checkinActive ?? false) : checkinActive;
  const id = (name: string) => (verifiedOnly ? `verified-${name}` : name);

  const [dateInput, setDateInput] = useState('');
  const [endInput, setEndInput] = useState('');
  const [details, setDetails] = useState('');
  const [error, setError] = useState('');
  const datePickerRef = useRef<DateTimePickerHandle>(null);
  const endPickerRef = useRef<TimePickerHandle>(null);

  function reset() {
    setDateInput('');
    setEndInput('');
    setDetails('');
    datePickerRef.current?.reset();
    endPickerRef.current?.reset();
    setError('');
  }

  const mutation = useMutation({
    mutationFn: async ({ details: written, ...params }: { strikeDate: string; strikeEnd?: string; details: string }) =>
      verifiedOnly
        ? scheduleVerifiedStrike(authFetch, initiativeId, { ...params, ...(await eventDetailsBody(initiativeId, 'strike', written, { at: params.strikeDate, channel: 'verified' })) }).then(() => null)
        : scheduleStrike(authFetch, initiativeId, { ...params, ...(await eventDetailsBody(initiativeId, 'strike', written, { at: params.strikeDate })) }),
    onSuccess: (result) => {
      if (result === null) {
        refreshVerifiedEvents(queryClient, initiativeId);
        reset();
        onScheduled?.();
        return;
      }
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
        old
          ? {
              ...old,
              status: result.status,
              strikeDate: result.strikeDate,
              strikeEnd: result.strikeEnd,
              checkinEnabled: result.checkinEnabled,
              strikeDetails: result.strikeDetails,
              strikeDetailsSealed: result.strikeDetailsSealed === true,
            }
          : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
      reset();
      onScheduled?.();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'shifts_outside_strike') setError(t('organizerStrike.errorShiftsOutside'));
      else setError(composerError(err, 'organizerStrike.errorGeneric'));
    },
  });

  function submit() {
    if (datePickerRef.current?.isIncomplete()) {
      setError(t('organizerStrike.errorDateIncomplete'));
      return;
    }
    if (!dateInput) {
      setError(t('organizerStrike.errorMissingDate'));
      return;
    }
    if (new Date(dateInput).getTime() <= Date.now()) {
      setError(t('organizerStrike.errorDateInPast'));
      return;
    }
    if (new Date(dateInput).getTime() > Date.now() + MAX_EVENT_HORIZON_MS) {
      setError(t('organizerStrike.errorDateTooFar'));
      return;
    }
    if (endPickerRef.current?.isIncomplete()) {
      setError(t('organizerStrike.errorEndIncomplete'));
      return;
    }
    let strikeEnd: string | undefined;
    if (endInput) {
      const endLocal = `${dateInput.slice(0, 10)}T${endInput}`;
      if (new Date(endLocal).getTime() <= new Date(dateInput).getTime()) {
        setError(t('organizerStrike.errorEndBeforeStart'));
        return;
      }
      strikeEnd = new Date(endLocal).toISOString();
    }
    mutation.mutate({
      strikeDate: new Date(dateInput).toISOString(),
      strikeEnd,
      details,
    });
  }

  return (
    <>
      {hasExistingUnion && (
        <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 mb-4 text-[13px] flex items-start gap-2">
          <Mark name="warning" className="h-6 w-auto shrink-0 mt-0.5" />
          <span>{t('organizerStrike.unionBackingWarning')}</span>
        </div>
      )}
      <DateTimePicker
        ref={datePickerRef}
        idPrefix={id('strike-date')}
        legend={t('organizerStrike.dateLabel')}
        legendClassName="pl-4.5"
        onChange={setDateInput}
      />
      <div className="mb-1">
        <TimePicker ref={endPickerRef} idPrefix={id('strike-end')} legend={t('organizerStrike.endTimeLabel')} onChange={setEndInput} />
      </div>
      <Field label={t('organizerStrike.detailsLabel')} htmlFor={id('strike-details')}>
        <textarea
          id={id('strike-details')}
          maxLength={TEXT_LIMITS.details}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          rows={2}
          className={detailsClass}
          placeholder={t('organizerStrike.detailsPlaceholder')}
        />
      </Field>
      {verifiedOnly ? (
        <p className="text-muted text-[11px] mb-3 -mt-2">{t('verifiedEvents.onlyHint')}</p>
      ) : (
        <>
          <p className="text-muted text-[11px] mb-3 -mt-2">{t('organizerStrike.detailsHint')}</p>
          <p className="text-muted text-[11px] mb-3">{t('organizerStrike.notifyNote')}</p>
        </>
      )}
      {currentDate && (
        <p className="text-muted text-[13px] mb-3">{t('organizerStrike.rescheduleNote', { date: formatDateTime(currentDate) })}</p>
      )}
      {postedCodeWillChange(currentCheckin, currentDate, dateInput) && (
        <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 mb-3 text-[13px] flex items-start gap-2">
          <Mark name="warning" className="h-6 w-auto shrink-0 mt-0.5" />
          <span>{t('organizerStrike.checkinCodeWillChange')}</span>
        </div>
      )}
      <ErrorBox text={error} />
      <Button onClick={submit} disabled={mutation.isPending}>
        {mutation.isPending ? t('organizerStrike.submitCtaBusy') : t('organizerStrike.submitCta')}
      </Button>
    </>
  );
}

// The same for a meeting: its start, an optional end, and the details sealed as a strike's are.
export function MeetingScheduleForm({
  initiativeId,
  verifiedOnly = false,
  meetingDate = null,
  composerError,
  onScheduled,
}: {
  initiativeId: string;
  verifiedOnly?: boolean;
  meetingDate?: string | null;
  composerError: ComposerError;
  onScheduled?: () => void;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const slot = useVerifiedSlot(initiativeId, verifiedOnly);
  const currentDate = verifiedOnly ? (slot?.meeting?.at ?? null) : meetingDate;
  const id = (name: string) => (verifiedOnly ? `verified-${name}` : name);

  const [dateInput, setDateInput] = useState('');
  const [endInput, setEndInput] = useState('');
  const [details, setDetails] = useState('');
  const [error, setError] = useState('');
  const datePickerRef = useRef<DateTimePickerHandle>(null);
  const endPickerRef = useRef<TimePickerHandle>(null);

  function reset() {
    setDateInput('');
    setEndInput('');
    setDetails('');
    datePickerRef.current?.reset();
    endPickerRef.current?.reset();
    setError('');
  }

  const mutation = useMutation({
    mutationFn: async ({ details: written, ...params }: { meetingDate: string; meetingEnd?: string; details: string }) =>
      verifiedOnly
        ? scheduleVerifiedMeeting(authFetch, initiativeId, { ...params, ...(await eventDetailsBody(initiativeId, 'meeting', written, { at: params.meetingDate, channel: 'verified' })) }).then(() => null)
        : scheduleMeeting(authFetch, initiativeId, { ...params, ...(await eventDetailsBody(initiativeId, 'meeting', written, { at: params.meetingDate })) }),
    onSuccess: (result) => {
      if (result === null) {
        refreshVerifiedEvents(queryClient, initiativeId);
        reset();
        onScheduled?.();
        return;
      }
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
        old
          ? {
              ...old,
              meetingDate: result.meetingDate,
              meetingEnd: result.meetingEnd,
              meetingDetails: result.meetingDetails,
              meetingDetailsSealed: result.meetingDetailsSealed === true,
            }
          : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
      reset();
      onScheduled?.();
    },
    onError: (err) => {
      setError(composerError(err, 'organizerMeeting.errorGeneric'));
    },
  });

  function submit() {
    if (datePickerRef.current?.isIncomplete()) {
      setError(t('organizerMeeting.errorDateIncomplete'));
      return;
    }
    if (!dateInput) {
      setError(t('organizerMeeting.errorMissingDate'));
      return;
    }
    if (new Date(dateInput).getTime() <= Date.now()) {
      setError(t('organizerMeeting.errorDateInPast'));
      return;
    }
    if (new Date(dateInput).getTime() > Date.now() + MAX_EVENT_HORIZON_MS) {
      setError(t('organizerMeeting.errorDateTooFar'));
      return;
    }
    if (endPickerRef.current?.isIncomplete()) {
      setError(t('organizerMeeting.errorEndIncomplete'));
      return;
    }
    let meetingEnd: string | undefined;
    if (endInput) {
      const endLocal = `${dateInput.slice(0, 10)}T${endInput}`;
      if (new Date(endLocal).getTime() <= new Date(dateInput).getTime()) {
        setError(t('organizerMeeting.errorEndBeforeStart'));
        return;
      }
      meetingEnd = new Date(endLocal).toISOString();
    }
    mutation.mutate({
      meetingDate: new Date(dateInput).toISOString(),
      meetingEnd,
      details,
    });
  }

  return (
    <>
      <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md pr-4 pl-4.5 py-3 mb-4 text-[13px] flex items-start gap-2">
        <Mark name="info" className="h-6 w-auto shrink-0 mt-0.5" />
        <span>{t('organizerMeeting.privacyWarning')}</span>
      </div>
      <DateTimePicker ref={datePickerRef} idPrefix={id('meeting-date')} legend={t('organizerMeeting.dateLabel')} onChange={setDateInput} />
      <div className="mb-1">
        <TimePicker ref={endPickerRef} idPrefix={id('meeting-end')} legend={t('organizerMeeting.endTimeLabel')} onChange={setEndInput} />
      </div>
      <Field label={t('organizerMeeting.detailsLabel')} htmlFor={id('meeting-details')}>
        <textarea
          id={id('meeting-details')}
          maxLength={TEXT_LIMITS.details}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          rows={2}
          className={detailsClass}
          placeholder={t('organizerMeeting.detailsPlaceholder')}
        />
      </Field>
      {verifiedOnly ? (
        <p className="text-muted text-[11px] mb-3 -mt-2">{t('verifiedEvents.onlyHint')}</p>
      ) : (
        <>
          <p className="text-muted text-[11px] mb-3 -mt-2">{t('organizerMeeting.detailsHint')}</p>
          <p className="text-muted text-[11px] mb-3">{t('organizerMeeting.notifyNote')}</p>
        </>
      )}
      {currentDate && (
        <p className="text-muted text-[13px] mb-3">{t('organizerMeeting.rescheduleNote', { date: formatDateTime(currentDate) })}</p>
      )}
      <ErrorBox text={error} />
      <Button onClick={submit} disabled={mutation.isPending}>
        {mutation.isPending ? t('organizerMeeting.submitCtaBusy') : t('organizerMeeting.submitCta')}
      </Button>
    </>
  );
}
