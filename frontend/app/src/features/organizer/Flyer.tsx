// For the organizers: the flyer that invites coworkers, with its message, the join link and code, a QR
// code and, when this browser holds them, the invite words. The message typed here is only printed, never
// sent.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Field } from '../../components/ui';
import { Mark } from '../../components/marks';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { getJoinQr } from '../../api/initiatives';
import { markdownToHtml } from '../documents/markdown';
import { FlyerPost } from './FlyerPost';
import { writeAndPrint } from '../../lib/printWindow';
import { PRINT_LOGO } from '../../themes/brand';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { heldInviteSecret } from '../../crypto/groupKeyStore';
import { inviteSecretFromText, inviteSecretText, inviteWords, type InviteLanguage } from '../../crypto/inviteWords';
import { flyerQrSrc, joinLinkHere } from './flyerQr';
import { heldSigningKey, useTeamKeys } from '../../crypto/teamKeyStore';
import { keyFingerprint } from '../../crypto/postBinding';

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

// The printed sheet and its preview, built from the flyer's message, the join link and code, the QR image
// and the invite words.
export function buildFlyerHtml(opts: {
  text: string;
  code: string;
  joinUrl: string;
  qrSrc: string;
  logoSrc: string | null;
  labels: { scan: string; code: string; tagline: string; appName: string; words?: string };
  inviteWords?: string | null;
}): string {
  return `<div style="max-width:600px;width:100%;margin:0 auto;background:#ffffff;color:#14181C;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;padding:7.3333%;box-sizing:border-box;">
    <style>
      .flyer-md > :first-child{margin-top:0;}
      .flyer-md > :last-child{margin-bottom:0;}
      .flyer-md h1{font-size:32px;font-weight:700;line-height:1.2;margin:0 0 12px;}
      .flyer-md h2{font-size:25px;font-weight:700;line-height:1.25;margin:18px 0 8px;}
      .flyer-md h3{font-size:21px;font-weight:700;margin:16px 0 6px;}
      .flyer-md p{font-size:21px;line-height:1.5;margin:0 0 14px;}
      .flyer-md ul,.flyer-md ol{font-size:21px;line-height:1.5;margin:0 0 14px;padding-left:1.4em;}
      .flyer-md li{margin:0 0 4px;}
      .flyer-md strong{font-weight:700;}
      .flyer-md em{font-style:italic;}
      .flyer-md a{color:#14181C;text-decoration:underline;word-break:break-all;}
      .flyer-md code{font-family:ui-monospace,monospace;background:#f0f0f0;padding:1px 4px;border-radius:3px;font-size:0.9em;}
      .flyer-md blockquote{border-left:3px solid #14181C;margin:0 0 14px;padding-left:12px;color:#444;}
      .flyer-md hr{border:none;border-top:1px solid #ccc;margin:16px 0;}
    </style>
    <div class="flyer-md" style="margin:0 0 30px;">${markdownToHtml(opts.text)}</div>
    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:22px;border:2px solid #14181C;border-radius:12px;padding:20px;">
      <img src="${escapeHtml(opts.qrSrc)}" width="150" height="150" alt="" style="image-rendering:pixelated;display:block;flex:0 0 auto;"/>
      <div style="flex:1 1 180px;min-width:0;">
        <div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#666;">${escapeHtml(opts.labels.scan)}</div>
        <div style="font-size:15px;word-break:break-all;margin:3px 0 14px;">${escapeHtml(opts.joinUrl)}</div>
        <div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#666;">${escapeHtml(opts.labels.code)}</div>
        <div style="font-family:ui-monospace,'SF Mono',monospace;font-size:30px;font-weight:700;letter-spacing:3px;">${escapeHtml(opts.code)}</div>
        ${
          opts.inviteWords
            ? `<div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#666;margin-top:14px;">${escapeHtml(opts.labels.words ?? '')}</div>
        <div style="font-size:20px;font-weight:700;line-height:1.35;">${escapeHtml(opts.inviteWords)}</div>`
            : ''
        }
      </div>
    </div>
    <div style="display:flex;align-items:center;gap:12px;margin-top:26px;padding-top:16px;border-top:1px solid #e0e0e0;color:#666;font-size:13px;">
      <span>${escapeHtml(opts.labels.tagline)}</span>
      ${
        opts.logoSrc
          ? `<img src="${escapeHtml(opts.logoSrc)}" alt="${escapeHtml(opts.labels.appName)}" style="height:34px;width:auto;display:block;"/>`
          : `<span style="font-size:20px;font-weight:700;color:#14181C;">${escapeHtml(opts.labels.appName)}</span>`
      }
    </div>
  </div>`;
}

export function workplaceLabel(domain: string): string {
  const withoutSuffix = domain.replace(/\.[a-z0-9-]+$/i, '');
  return withoutSuffix || domain;
}

function useFingerprint(publicKey: string | null): string | null {
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setFingerprint(null);
    if (publicKey) void keyFingerprint(publicKey).then((f) => !cancelled && setFingerprint(f));
    return () => {
      cancelled = true;
    };
  }, [publicKey]);
  return fingerprint;
}

// The invite words and this app's signing key come from what this browser holds. Only the server's QR
// image of the bare join link is fetched, and used when no words are held.
export function Flyer({ initiativeId, domain, inPerson = false }: { initiativeId: string; domain: string; inPerson?: boolean }) {
  const { t, i18n } = useTranslation();
  const { authFetch, session } = useAuth();
  const printLogo = PRINT_LOGO;
  const qrQuery = useQuery({ queryKey: ['join-qr', initiativeId], queryFn: () => getJoinQr(authFetch, initiativeId) });
  const [text, setText] = useState(() =>
    inPerson ? t('flyer.defaultTextInPerson', { title: domain }) : t('flyer.defaultText', { domain: workplaceLabel(domain) }),
  );

  const labels = {
    scan: t('flyer.scanLabel'),
    code: t('flyer.codeLabel'),
    tagline: t('flyer.tagline'),
    appName: t('app.name'),
    words: t('inviteWords.label'),
  };
  const subject = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const secret = subject ? heldInviteSecret(initiativeId, subject) : null;
  const language: InviteLanguage = i18n.language.startsWith('es') ? 'es' : 'en';
  const flyerWords = secret ? inviteWords(secret, language).join(' ') : null;
  const secretText = secret ? inviteSecretText(secret) : null;
  useTeamKeys();
  const signing = subject ? heldSigningKey(initiativeId, subject) : null;
  const signerFingerprint = useFingerprint(signing?.publicKey ?? null);
  const qrSrc = useMemo(
    () => (qrQuery.data
      ? flyerQrSrc(qrQuery.data, { origin: window.location.origin, initiativeId }, secretText ? inviteSecretFromText(secretText) : null, language, signerFingerprint)
      : null),
    [qrQuery.data, secretText, language, initiativeId, signerFingerprint],
  );
  const logoSrc = printLogo ? new URL(printLogo, window.location.origin).href : null;
  const html = qrQuery.data && qrSrc
    ? buildFlyerHtml({
        text,
        code: initiativeId,
        joinUrl: secretText ? joinLinkHere(window.location.origin, initiativeId) : qrQuery.data.joinUrl,
        qrSrc,
        logoSrc,
        labels,
        inviteWords: flyerWords,
      })
    : null;

  function printFlyer() {
    if (!html) return;
    const win = window.open('', '_blank', 'width=720,height=900');
    if (!win) {
      window.alert(t('flyer.printBlocked'));
      return;
    }
    writeAndPrint(
      win,
      `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(t('flyer.docTitle'))}</title>` +
        `<style>@page{margin:14mm;} body{margin:0;background:#fff;}</style></head>` +
        `<body>${html}</body></html>`,
      t('common.closeAndBack'),
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <div>
            <div className="font-display text-base font-semibold mb-1">{t('flyer.heading')}</div>
            <p className="text-muted text-xs mb-4">{t('flyer.body')}</p>
          </div>
        <NoteMark
            name="flyer"
            className="shrink-0"
            fill="var(--color-surface)"
            secondaryFill="var(--color-red)"
            tertiaryFill="var(--mark-quiet)"
            shadow="var(--mark-shadow)"
            {...cardMark('flyer')}
          />
        </div>

        <Field label={t('flyer.textLabel')} htmlFor="flyer-text">
          <textarea
            id="flyer-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
          />
        </Field>
        <p className="text-muted text-xs -mt-2">{t('flyer.mdHint')}</p>

        {qrQuery.isLoading && <p className="text-muted text-sm mt-3">{t('flyer.loading')}</p>}
        {qrQuery.isError && (
          <p role="alert" className="text-danger-fg text-sm mt-3">
            {t('flyer.loadError')}
          </p>
        )}
      </Card>

      {html && (
        <div data-tutorial="flyer">
          <div className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">{t('flyer.previewLabel')}</div>
          <FlyerPost code={initiativeId}>
            <div data-tutorial="flyer-sheet" dangerouslySetInnerHTML={{ __html: html }} />
          </FlyerPost>
          <div className="mt-4">
            <Button onClick={printFlyer}>
              <Mark
                name="printer"
                className="h-7 w-auto"
                ink="var(--color-on-gold)"
                shadow="var(--color-on-gold)"
              />{' '}
              {t('flyer.printCta')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
