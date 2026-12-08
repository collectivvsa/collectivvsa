// Shows the build's open-source license notices inside the app, fetched as a text file from the app's own
// site.
import { useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useLoaderData, useLocation, useNavigate } from 'react-router-dom';

export const NOTICES_PATH = '/third-party-notices.txt';

export async function loader(): Promise<string> {
  let res: Response;
  try {
    res = await fetch(NOTICES_PATH);
  } catch {
    throw new Error('notices_unreachable');
  }
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !type.startsWith('text/plain')) throw new Error('notices_unavailable');
  return res.text();
}

export default function OpenSourceLicenses() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const text = useLoaderData() as string;

  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const goBack = () => (location.key === 'default' ? navigate('/') : navigate(-1));
  const back = (
    <button
      type="button"
      onClick={goBack}
      className="inline-flex items-center gap-1.5 font-mono text-[13px] text-teal underline underline-offset-2 bg-transparent border-0 p-0 cursor-pointer"
    >
      {t('legal.backCta')}
    </button>
  );

  return (
    <div>
      <div className="mb-6">{back}</div>
      <h1 className="font-display font-bold leading-[1.1] tracking-tight mb-7" style={{ fontSize: 'clamp(24px, 4vw, 34px)' }}>
        {t('siteFooter.openSourceLicenses')}
      </h1>
      <pre lang="en" className="font-mono text-[12px] leading-relaxed text-text/85 whitespace-pre-wrap break-words m-0">
        {text}
      </pre>
      <div className="mt-10 pt-6 border-t-2 border-border">{back}</div>
    </div>
  );
}
