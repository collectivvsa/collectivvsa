// A value shown with a copy button, used for secrets such as an organizer key or a recovery code. The
// app's clipboard helper clears the copied value after a minute when it can tell the clipboard still holds
// it.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { copySecret } from '../../lib/clipboard';

interface CopyRowProps {
  value: string;
}

export function CopyRow({ value }: CopyRowProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [everCopied, setEverCopied] = useState(false);

  async function handleCopy() {
    if (!(await copySecret(value))) return;
    setCopied(true);
    setEverCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <>
    <div className="font-mono bg-bg border border-border flex items-center justify-between gap-2 rounded px-3 py-2 mt-1">
      <span className="min-w-0 break-all text-gold text-[15px] tracking-wide">{value}</span>
      <button
        type="button"
        onClick={handleCopy}
        className="mark-lift shrink-0 bg-transparent border-none text-muted cursor-pointer"
        aria-label={copied ? t('organizerCreatedNotice.copied') : t('organizerCreatedNotice.copy')}
        title={copied ? t('organizerCreatedNotice.copied') : t('organizerCreatedNotice.copy')}
      >
        {copied ? (
          <Mark name="check" className="h-5 w-auto shrink-0" />
        ) : (
          <Mark name="copy" className="h-5 w-auto shrink-0" />
        )}
      </button>
    </div>
    {everCopied && <p className="text-muted text-[12px] mt-1">{t('clipboard.clearedAfterAMinute')}</p>}
    </>
  );
}
