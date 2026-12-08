// Shows a post's photo. It is fetched with the member's session each time it is shown, held as a temporary
// in-page link, and released when it leaves the screen.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../auth/AuthContext';

export function PostImage({ postId }: { postId: string }) {
  const { t } = useTranslation();
  const { session, authBlob } = useAuth();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!session) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    setFailed(false);
    (async () => {
      try {
        const blob = await authBlob(`/posts/${postId}/image`);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [postId, session, authBlob]);

  if (failed) {
    return <div className="text-muted text-xs mt-2">{t('postImage.failed')}</div>;
  }
  if (!url) {
    return <div className="bg-surface border border-border rounded-md h-40 mt-2 animate-pulse" aria-hidden="true" />;
  }
  return <img src={url} alt={t('postImage.alt')} className="mt-2 max-h-80 rounded-md border border-border" />;
}
