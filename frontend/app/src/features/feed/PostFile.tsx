// A post's PDF, offered as a download only and never shown in the page. Nothing is fetched until the
// member asks for it, and then it is fetched with their session and handed to the browser as a download.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { useAuth } from '../../auth/AuthContext';

export function PostFile({ postId, fileName }: { postId: string; fileName: string }) {
  const { t } = useTranslation();
  const { session, authBlob } = useAuth();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function download() {
    if (!session || busy) return;
    setFailed(false);
    setBusy(true);
    try {
      const blob = await authBlob(`/posts/${postId}/file`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={download}
        disabled={busy}
        className="inline-flex items-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-[13px] hover:border-teal/60 disabled:opacity-60"
      >
        <Mark name="file" className="h-5 w-auto shrink-0" />
        <span className="truncate max-w-[16rem]">{fileName}</span>
        <Mark name="download" className="h-5 w-auto shrink-0" />
        <span className="text-muted text-[11px]">{busy ? t('postFile.downloading') : t('postFile.download')}</span>
      </button>
      {failed && <div className="text-muted text-xs mt-1">{t('postFile.failed')}</div>}
    </div>
  );
}
