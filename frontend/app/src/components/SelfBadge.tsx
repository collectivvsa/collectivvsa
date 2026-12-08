// The signed-in person's own badge, on their dashboard or in the operator console: their name (or their
// role, when they have none), role, avatar, emblem and the marks they hold. Tapping it opens Settings.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { avatarSrc } from './avatars';
import { DEFAULT_EMBLEM, DEFAULT_EMBLEM_COLOR, formatEmblem, parseEmblem } from './emblemKeys';
import type { BadgeRole } from './badgeRole';
import { useActiveTheme } from '../themes/store';

export { SELF_LEVEL_TILE } from '../themes/art';

export function SelfBadge({
  username,
  handle,
  avatar,
  domain,
  standing,
  emblem = null,
  level = null,
  verified = null,
  cacheBust,
  onClick,
}: {
  username: string | null;
  handle: string | null;
  avatar: string;
  domain: string;
  standing: BadgeRole;
  emblem?: string | null;
  level?: { glyph: ReactNode; label: string } | null;
  verified?: { glyph: ReactNode; label: string } | null;
  cacheBust?: number;
  onClick?: () => void;
}) {
  const { t } = useTranslation();
  const { art } = useActiveTheme();
  const lead = standing !== 'member';
  const roleLabel = t(`selfBadge.${standing}`);
  const name = username ?? roleLabel;
  const described = `${name} — ${roleLabel}${level ? `, ${level.label}` : ''}${verified ? `, ${verified.label}` : ''}`;
  const card = (
    <art.SelfBadgeCard
      name={name}
      roleLabel={roleLabel}
      ariaLabel={described}
      avatarSrc={avatarSrc(avatar, cacheBust)}
      domain={domain}
      standing={standing}
      emblem={parseEmblem(emblem ?? (lead ? formatEmblem(DEFAULT_EMBLEM, DEFAULT_EMBLEM_COLOR) : null))}
      level={level ? { glyph: level.glyph } : null}
      verified={verified ? { glyph: verified.glyph } : null}
      seed={`${handle ?? ''}${username ?? ''}${standing}`}
    />
  );

  if (!onClick) return card;
  return (
    <button
      type="button"
      onClick={onClick}
      title={t('selfBadge.openSettings')}
      aria-label={`${described}. ${t('selfBadge.openSettings')}`}
      className="block w-full cursor-pointer transition-transform hover:-translate-y-0.5"
    >
      {card}
    </button>
  );
}
