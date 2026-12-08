// The composer's control for attaching one photo, prepared on this device without its metadata. Once one
// is attached, a warning says that what the picture shows can still identify someone.
import { useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { fileToStrippedBase64, ImageAttachError } from './imageAttach';

export function PhotoAttachField({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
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
      onChange(await fileToStrippedBase64(file));
    } catch (err) {
      setError(err instanceof ImageAttachError ? t('photoAttach.error') : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0">
      {value ? (
        <div className="flex items-start gap-3">
          <img
            src={`data:image/jpeg;base64,${value}`}
            alt={t('photoAttach.previewAlt')}
            className="h-14 w-14 shrink-0 object-cover rounded-md border border-border"
          />
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => onChange(null)}
              className="block bg-transparent border-none text-muted text-xs cursor-pointer hover:text-text px-0"
            >
              {t('photoAttach.remove')}
            </button>
            <p className="text-muted text-[11px] mt-1 leading-snug">{t('photoAttach.warning')}</p>
          </div>
        </div>
      ) : (
        <label className="inline-flex items-center gap-1.5 text-teal text-[13px] cursor-pointer">
          <input type="file" accept="image/*" className="sr-only" onChange={onSelect} disabled={busy} />
          <Mark name="picture" className="h-8 w-auto shrink-0" />
          {busy ? t('photoAttach.processing') : t('photoAttach.attachCta')}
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
