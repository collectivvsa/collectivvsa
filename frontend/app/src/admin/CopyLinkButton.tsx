// A button in the console that copies a link to a console view, for pasting into the reader's own chat.
// The link carries only the console's opaque references.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../components/marks';
import { deepLinkUrl, type AdminDeepLink } from './deepLinks';

export function CopyLinkButton({
  link,
  label,
  className = '',
  title,
}: {
  link: AdminDeepLink;
  label?: string;
  className?: string;
  title?: string;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(deepLinkUrl(link));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
    }
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      title={title ?? t('admin.copyLink.title')}
      className={`mark-lift inline-flex items-center gap-1 font-mono text-xs text-muted hover:text-text border-2 border-border rounded-sm px-2 py-0.5 ${className}`}
    >
      {copied ? (
        <Mark name="check" className="h-4 w-auto shrink-0" />
      ) : (
        <Mark name="link" className="h-4 w-auto shrink-0" />
      )}
      {copied ? t('admin.copyLink.copied') : (label ?? t('admin.copyLink.label'))}
    </button>
  );
}
