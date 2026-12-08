// The form for a meeting invitation: time, in person or virtual, the place or link, and a note. Used in a
// member's conversation with the organizing team and in the organizers' room.
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, DateTimePicker, Field, TextInput, type DateTimePickerHandle } from '../../components/ui';
import type { TeamMeeting } from '../../api/noShortcuts';

// The server's own bounds, checked here before sending: a time in the next 90 days, and a place.
export const MEETING_DAYS_AHEAD = 90;
export const MEETING_WHERE_MAX = 300;
const NOTE_MAX = 2000;
const DAY_MS = 86_400_000;

export interface MeetingDraft {
  at: string;
  mode: TeamMeeting['mode'];
  where: string;
  note?: string;
}

const TEXTAREA_CLASS =
  'font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical';

export function MeetingForm({
  onSend,
  busy,
  error: serverError,
}: {
  onSend: (draft: MeetingDraft) => Promise<unknown>;
  busy?: boolean;
  error?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const whenRef = useRef<DateTimePickerHandle>(null);
  const [when, setWhen] = useState('');
  const [mode, setMode] = useState<TeamMeeting['mode']>('in_person');
  const [where, setWhere] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  async function submit() {
    if (whenRef.current?.isIncomplete()) {
      setError(t('organizerMeeting.errorDateIncomplete'));
      return;
    }
    if (!when) {
      setError(t('organizerMeeting.errorMissingDate'));
      return;
    }
    const at = new Date(when).getTime();
    const now = Date.now();
    if (!Number.isFinite(at) || at <= now) {
      setError(t('organizerMeeting.errorDateInPast'));
      return;
    }
    if (at > now + MEETING_DAYS_AHEAD * DAY_MS) {
      setError(t('organizerMeeting.errorDateTooFar'));
      return;
    }
    if (!where.trim()) {
      setError(t('meetings.errorWhere'));
      return;
    }
    setError('');
    try {
      await onSend({ at: new Date(at).toISOString(), mode, where: where.trim(), ...(note.trim() ? { note: note.trim() } : {}) });
    } catch {
    }
  }

  const shown = error || serverError;
  return (
    <div data-testid="meeting-form">
      <DateTimePicker ref={whenRef} idPrefix={`${id}-when`} legend={t('meetings.whenLabel')} legendClassName="pl-4.5" onChange={setWhen} />
      <fieldset className="mt-3 mb-4 border-0 p-0">
        <legend className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">{t('meetings.modeLabel')}</legend>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {(['in_person', 'virtual'] as const).map((m) => (
            <label key={m} className="flex items-center gap-2 text-[13px] cursor-pointer">
              <input type="radio" className="shrink-0" name={`${id}-mode`} value={m} checked={mode === m} onChange={() => setMode(m)} />
              {m === 'in_person' ? t('meetings.inPerson') : t('meetings.virtual')}
            </label>
          ))}
        </div>
      </fieldset>
      <Field label={mode === 'virtual' ? t('meetings.linkLabel') : t('meetings.placeLabel')} htmlFor={`${id}-where`}>
        <TextInput id={`${id}-where`} value={where} maxLength={MEETING_WHERE_MAX} onChange={(e) => setWhere(e.target.value)} />
      </Field>
      <Field label={t('meetings.noteLabel')} htmlFor={`${id}-note`}>
        <textarea id={`${id}-note`} value={note} maxLength={NOTE_MAX} rows={2} onChange={(e) => setNote(e.target.value)} className={TEXTAREA_CLASS} />
      </Field>
      {shown && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
          {shown}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button onClick={() => void submit()} disabled={busy}>
          {busy ? t('teamThread.sendCtaBusy') : t('meetings.sendCta')}
        </Button>
      </div>
    </div>
  );
}
