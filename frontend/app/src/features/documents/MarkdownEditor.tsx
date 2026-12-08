// A markdown text box with formatting tips and a preview drawn on this device as the text is typed. It
// sends nothing itself.
import { useTranslation } from 'react-i18next';
import { renderMarkdownWithConflicts } from './markdown';

export function MarkdownEditor({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2">
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={12}
        className="w-full rounded-md border border-border bg-surface p-2 font-mono text-[13px] leading-relaxed resize-y"
      />
      <p className="text-[11px] text-muted [overflow-wrap:anywhere]">{t('documents.markdownTips')}</p>
      <div className="rounded-md border border-border/50 bg-surface/40 p-3">
        <div className="text-[10px] uppercase tracking-wide text-muted mb-1">{t('documents.preview')}</div>
        <div className="text-[13px]">
          {value.trim() ? renderMarkdownWithConflicts(value) : <span className="text-muted italic">{t('documents.previewEmpty')}</span>}
        </div>
      </div>
    </div>
  );
}
