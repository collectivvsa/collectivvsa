// Chooses how a document is edited: the formatted editor, or its markdown source, which is used while
// conflict markers remain. It sends nothing itself.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hasConflictMarkers } from './markdown';
import { MarkdownEditor } from './MarkdownEditor';
import { RichTextEditor } from './RichTextEditor';

export function DocumentEditor({
  value,
  onChange,
  placeholder,
  title,
  onTitleChange,
  meta,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  title?: string;
  onTitleChange?: (v: string) => void;
  meta?: string;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'rich' | 'source'>(() => (hasConflictMarkers(value) ? 'source' : 'rich'));
  const conflictsRemain = hasConflictMarkers(value);
  const effective = conflictsRemain ? 'source' : mode;

  return (
    <div className="flex flex-col gap-2">
      {conflictsRemain ? (
        <p className="text-[12px] text-muted">{t('documents.editor.conflictSourceNote')}</p>
      ) : (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setMode(mode === 'source' ? 'rich' : 'source')}
            className="text-[11px] text-muted underline decoration-dotted cursor-pointer hover:text-fg"
          >
            {mode === 'source' ? t('documents.editor.useRichMode') : t('documents.editor.useSourceMode')}
          </button>
        </div>
      )}
      {effective === 'source' ? (
        <>
          {onTitleChange && (
            <input
              value={title ?? ''}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder={t('documents.titlePlaceholder')}
              maxLength={200}
              className="w-full rounded-md border border-border bg-surface px-3 py-2 font-display text-lg"
            />
          )}
          <MarkdownEditor value={value} onChange={onChange} placeholder={placeholder} />
        </>
      ) : (
        <RichTextEditor
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          pageTitle={title}
          onPageTitleChange={onTitleChange}
          pageMeta={meta}
        />
      )}
    </div>
  );
}
