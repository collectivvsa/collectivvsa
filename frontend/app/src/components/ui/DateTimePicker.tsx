// The date and time pickers of the forms that schedule an event. They hand the chosen time to the form and
// send nothing themselves.
import { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import { useTranslation } from 'react-i18next';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

const MINUTE_STEP = 5;
const MINUTES = Array.from({ length: 60 / MINUTE_STEP }, (_, i) => i * MINUTE_STEP);

function todayLocalISODate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export interface DateTimePickerHandle {
  reset: () => void;
  isIncomplete: () => boolean;
}

export interface DateTimePickerProps {
  idPrefix: string;
  legend: string;
  legendClassName?: string;
  onChange: (value: string) => void;
}

export const DateTimePicker = forwardRef<DateTimePickerHandle, DateTimePickerProps>(function DateTimePicker(
  { idPrefix, legend, legendClassName = '', onChange },
  ref,
) {
  const { t } = useTranslation();
  const [date, setDate] = useState<string>('');
  const [hour12, setHour12] = useState<number | ''>('');
  const [minute, setMinute] = useState<number | ''>('');
  const [meridiem, setMeridiem] = useState<'AM' | 'PM' | ''>('');

  const allFilled = date !== '' && hour12 !== '' && minute !== '' && meridiem !== '';
  const anyFilled = date !== '' || hour12 !== '' || minute !== '' || meridiem !== '';
  const incomplete = anyFilled && !allFilled;

  useImperativeHandle(ref, () => ({
    reset() {
      setDate('');
      setHour12('');
      setMinute('');
      setMeridiem('');
    },
    isIncomplete() {
      return incomplete;
    },
  }));

  useEffect(() => {
    if (!allFilled) {
      onChange('');
      return;
    }
    const h = hour12 as number;
    const hour24 = meridiem === 'PM' ? (h === 12 ? 12 : h + 12) : h === 12 ? 0 : h;
    onChange(`${date}T${pad(hour24)}:${pad(minute as number)}`);
  }, [allFilled, date, hour12, minute, meridiem]);

  const fieldClass =
    'font-body bg-bg border border-border text-text px-2 py-2.5 rounded-md text-sm outline-none focus:border-gold';

  return (
    <fieldset className="mb-1 border-0 p-0">
      <legend className={`font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5 ${legendClassName}`}>{legend}</legend>
      <div className="flex flex-wrap gap-2">
        <input
          type="date"
          id={`${idPrefix}-date`}
          aria-label={t('dateTimePicker.dateLabel')}
          className={fieldClass}
          min={todayLocalISODate()}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <select
          id={`${idPrefix}-hour`}
          aria-label={t('dateTimePicker.hourLabel')}
          className={fieldClass}
          value={hour12}
          onChange={(e) => setHour12(e.target.value ? Number(e.target.value) : '')}
        >
          <option value="">{t('dateTimePicker.hourPlaceholder')}</option>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>
        <select
          id={`${idPrefix}-minute`}
          aria-label={t('dateTimePicker.minuteLabel')}
          className={fieldClass}
          value={minute}
          onChange={(e) => setMinute(e.target.value ? Number(e.target.value) : '')}
        >
          <option value="">{t('dateTimePicker.minutePlaceholder')}</option>
          {MINUTES.map((m) => (
            <option key={m} value={m}>
              {pad(m)}
            </option>
          ))}
        </select>
        <select
          id={`${idPrefix}-meridiem`}
          aria-label={t('dateTimePicker.meridiemLabel')}
          className={fieldClass}
          value={meridiem}
          onChange={(e) => setMeridiem(e.target.value as 'AM' | 'PM' | '')}
        >
          <option value="">{t('dateTimePicker.meridiemPlaceholder')}</option>
          <option value="AM">{t('dateTimePicker.am')}</option>
          <option value="PM">{t('dateTimePicker.pm')}</option>
        </select>
      </div>
      {incomplete && (
        <p role="alert" className="text-danger-fg text-[11px] mt-1.5">
          {t('dateTimePicker.incompleteWarning')}
        </p>
      )}
    </fieldset>
  );
});

export interface TimePickerHandle {
  reset: () => void;
  isIncomplete: () => boolean;
}

export interface TimePickerProps {
  idPrefix: string;
  legend: string;
  onChange: (value: string) => void;
}

export const TimePicker = forwardRef<TimePickerHandle, TimePickerProps>(function TimePicker(
  { idPrefix, legend, onChange },
  ref,
) {
  const { t } = useTranslation();
  const [hour12, setHour12] = useState<number | ''>('');
  const [minute, setMinute] = useState<number | ''>('');
  const [meridiem, setMeridiem] = useState<'AM' | 'PM' | ''>('');

  const allFilled = hour12 !== '' && minute !== '' && meridiem !== '';
  const anyFilled = hour12 !== '' || minute !== '' || meridiem !== '';
  const incomplete = anyFilled && !allFilled;

  useImperativeHandle(ref, () => ({
    reset() {
      setHour12('');
      setMinute('');
      setMeridiem('');
    },
    isIncomplete() {
      return incomplete;
    },
  }));

  useEffect(() => {
    if (!allFilled) {
      onChange('');
      return;
    }
    const h = hour12 as number;
    const hour24 = meridiem === 'PM' ? (h === 12 ? 12 : h + 12) : h === 12 ? 0 : h;
    onChange(`${pad(hour24)}:${pad(minute as number)}`);
  }, [allFilled, hour12, minute, meridiem]);

  const fieldClass =
    'font-body bg-bg border border-border text-text px-2 py-2.5 rounded-md text-sm outline-none focus:border-gold';

  return (
    <fieldset className="mb-1 border-0 p-0">
      <legend className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        <select
          id={`${idPrefix}-hour`}
          aria-label={t('dateTimePicker.endHourLabel')}
          className={fieldClass}
          value={hour12}
          onChange={(e) => setHour12(e.target.value ? Number(e.target.value) : '')}
        >
          <option value="">{t('dateTimePicker.hourPlaceholder')}</option>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>
        <select
          id={`${idPrefix}-minute`}
          aria-label={t('dateTimePicker.endMinuteLabel')}
          className={fieldClass}
          value={minute}
          onChange={(e) => setMinute(e.target.value ? Number(e.target.value) : '')}
        >
          <option value="">{t('dateTimePicker.minutePlaceholder')}</option>
          {MINUTES.map((m) => (
            <option key={m} value={m}>
              {pad(m)}
            </option>
          ))}
        </select>
        <select
          id={`${idPrefix}-meridiem`}
          aria-label={t('dateTimePicker.endMeridiemLabel')}
          className={fieldClass}
          value={meridiem}
          onChange={(e) => setMeridiem(e.target.value as 'AM' | 'PM' | '')}
        >
          <option value="">{t('dateTimePicker.meridiemPlaceholder')}</option>
          <option value="AM">{t('dateTimePicker.am')}</option>
          <option value="PM">{t('dateTimePicker.pm')}</option>
        </select>
      </div>
      {incomplete && (
        <p role="alert" className="text-danger-fg text-[11px] mt-1.5">
          {t('dateTimePicker.incompleteWarning')}
        </p>
      )}
    </fieldset>
  );
});
