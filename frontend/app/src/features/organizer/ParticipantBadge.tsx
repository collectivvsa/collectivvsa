// One member's badge on the roster and the members wall: their name and a line under it, their avatar, the
// group's domain, an organizer's emblem, whether they are muted, and their level and in-person check as
// far as this reader may see them.
import { useTranslation } from 'react-i18next';
import { avatarSrc } from '../../components/avatars';
import type { BadgeRole } from '../../components/badgeRole';
import { DEFAULT_EMBLEM, DEFAULT_EMBLEM_COLOR, formatEmblem, parseEmblem } from '../../components/emblemKeys';
import { NoteMark } from '../../components/noteMarks';
import { useActiveTheme } from '../../themes/store';
import { LEVEL_MARKS, levelLabel, type ShownLevel } from '../ladder/ladderLevels';
import { VerifiedMark } from '../verified/verified';

export function ParticipantBadge({
  username,
  subtitle,
  avatar,
  domain,
  muted,
  emblem = null,
  standing,
  level = null,
  verified = false,
}: {
  username: string;
  subtitle: string;
  avatar: string;
  domain: string;
  muted: boolean;
  emblem?: string | null;
  standing: BadgeRole;
  level?: ShownLevel | null;
  verified?: boolean;
}) {
  const { t } = useTranslation();
  const { art } = useActiveTheme();
  const lead = standing !== 'member';
  const levelName = level ? levelLabel(t, level) : null;
  const verifiedName = verified ? t('verified.label') : null;
  const mutedLabel = t('organizerFeed.mutedBadge');
  return (
    <art.ParticipantBadge
      username={username}
      subtitle={subtitle}
      ariaLabel={`${username}, ${subtitle}${levelName ? `, ${levelName}` : ''}${verifiedName ? `, ${verifiedName}` : ''}${muted ? `, ${mutedLabel.toLowerCase()}` : ''}`}
      avatarSrc={avatarSrc(avatar)}
      domain={domain}
      muted={muted}
      mutedLabel={mutedLabel}
      emblem={parseEmblem(emblem ?? (lead ? formatEmblem(DEFAULT_EMBLEM, DEFAULT_EMBLEM_COLOR) : null))}
      standing={standing}
      level={
        level && levelName
          ? {
              level,
              label: levelName,
              glyph: (size) => (
                <NoteMark name={LEVEL_MARKS[level].mark} fill={LEVEL_MARKS[level].fill} secondaryFill="var(--color-gold)" shadow="var(--mark-shadow)" size={size} />
              ),
            }
          : null
      }
      verified={verifiedName ? { label: verifiedName, glyph: (size) => <VerifiedMark size={size} /> } : null}
      seed={username}
    />
  );
}
