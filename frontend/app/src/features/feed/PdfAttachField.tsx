// The composer's control for attaching one PDF. The chosen file is held in the page until the post is
// sent, and once one is attached a warning says what its visible text can still reveal.
import { useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { fileToPdfAttachment, FileAttachError, type PdfAttachment } from './fileAttach';

export function PdfAttachField({
  value,
  onChange,
}: {
  value: PdfAttachment | null;
  onChange: (value: PdfAttachment | null) => void;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setBusy(true);
    try {
      onChange(await fileToPdfAttachment(file));
    } catch (err) {
      setError(err instanceof FileAttachError ? t(`pdfAttach.${err.message}`, { defaultValue: t('pdfAttach.error') }) : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0">
      {value ? (
        <div className="flex items-start gap-3">
          <div className="flex items-center gap-2 min-w-0 rounded-md border border-border bg-surface px-2.5 py-1.5">
            <Mark name="file" className="h-5 w-auto shrink-0" />
            <span className="text-[13px] truncate max-w-[12rem]">{value.fileName}</span>
            <button
              type="button"
              onClick={() => onChange(null)}
              aria-label={t('pdfAttach.remove')}
              className="mark-lift shrink-0 bg-transparent border-none text-muted cursor-pointer hover:text-text px-0"
            >
              <Mark name="close" className="h-4 w-auto shrink-0" />
            </button>
          </div>
          <p className="text-muted text-[11px] leading-snug flex-1 min-w-0">{t('pdfAttach.warning')}</p>
        </div>
      ) : (
        <label className="inline-flex items-center gap-1.5 text-teal text-[13px] cursor-pointer">
          <input type="file" accept="application/pdf,.pdf" className="sr-only" onChange={onSelect} disabled={busy} />
          <Mark name="clip" className="h-5 w-auto shrink-0" />
          {busy ? t('pdfAttach.processing') : t('pdfAttach.attachCta')}
        </label>
      )}
      {error && (
        <p className="text-red text-[11px] mt-1" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
