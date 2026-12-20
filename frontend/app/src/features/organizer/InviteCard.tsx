// The card for inviting coworkers: the flyer's own QR code and a button that copies the link it carries.
// On the organizer's dashboard while nobody else has joined, and at the top of the flyer in Manage.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useJoinQr } from './useJoinQr';
import { copySecret } from '../../lib/clipboard';

export function InviteCard({ initiativeId, variant, onOpenFlyer }: { initiativeId: string; variant: 'first' | 'manage'; onOpenFlyer?: () => void }) {
  const { t } = useTranslation();
  const { qrSrc, link } = useJoinQr(initiativeId);
  const [copied, setCopied] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(reset.current), []);
  const first = variant === 'first';

  async function copyLink() {
    if (!link) return;
    if (!(await copySecret(link))) return;
    setCopied(true);
    clearTimeout(reset.current);
    reset.current = setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Card className={first ? 'mb-4' : ''} data-testid={first ? 'first-invite-card' : 'manage-invite-card'}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div className="min-w-0">
          <h2 className="font-display text-base font-semibold mb-1">{t(first ? 'inviteCard.firstHeading' : 'inviteCard.heading')}</h2>
          <p className="text-muted text-[13px] mb-4">{t(first ? 'inviteCard.firstBody' : 'inviteCard.body')}</p>
        </div>
        <NoteMark
          name="groupHat"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-gold)"
          shadow="var(--mark-shadow)"
          {...cardMark('groupHat')}
        />
      </div>
      {qrSrc && (
        <img
          src={qrSrc}
          alt=""
          width={176}
          height={176}
          data-testid="invite-qr"
          className="block mb-4 bg-white p-2 border-2 border-border rounded-[4px]"
          style={{ imageRendering: 'pixelated' }}
        />
      )}
      <div className="flex flex-wrap gap-3">
        <Button onClick={() => void copyLink()} disabled={!link}>
          {copied ? t('organizerCreatedNotice.copied') : t('inviteCard.copyLink')}
        </Button>
        {first && onOpenFlyer && (
          <Button variant="secondary" onClick={onOpenFlyer}>
            {t('inviteCard.openFlyer')}
          </Button>
        )}
      </div>
    </Card>
  );
}
