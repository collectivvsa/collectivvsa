// The plain theme's member badges for the roster, the members wall and the reader's own badge. It draws
// only what it is given and sends nothing.
import type { ParticipantBadgeProps, SelfBadgeCardProps } from '../../art';
import { SELF_LEVEL_TILE } from '../../art';
import { badgeFill } from '../../../components/badgeRole';
import { PlainEmblem } from './Emblem';

const LEVEL_SIZE = 30;

export function PlainParticipantBadge({ username, subtitle, ariaLabel, avatarSrc, domain, muted, mutedLabel, emblem, standing, level, verified }: ParticipantBadgeProps) {
  const { fill, ink } = badgeFill(standing);
  return (
    <div role="img" aria-label={ariaLabel} className="w-full overflow-hidden rounded-xl border border-border bg-surface text-center shadow-sm">
      <div className="truncate px-2 py-2 text-[11px] font-semibold uppercase tracking-wide" style={{ background: fill, color: ink }}>
        {domain}
      </div>
      <div className="relative mx-auto mt-4 h-[84px] w-[84px]">
        <img src={avatarSrc} alt="" width={84} height={84} className={`h-full w-full rounded-lg ${muted ? 'opacity-40 grayscale' : ''}`} />
        {emblem && (
          <span className="absolute -right-3 -top-3">
            <PlainEmblem emblem={emblem} size={34} />
          </span>
        )}
        {verified && (
          <span className="absolute -left-3 -top-3" title={verified.label} data-verified>
            {verified.glyph(LEVEL_SIZE)}
          </span>
        )}
        {level && (
          <span className="absolute -bottom-3 -left-3" title={level.label} data-level={level.level}>
            {level.glyph(LEVEL_SIZE)}
          </span>
        )}
        {muted && (
          <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-12 rounded bg-red px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-on-red">
            {mutedLabel}
          </span>
        )}
      </div>
      <div className="mt-4 truncate px-3 text-base font-semibold text-text">{username}</div>
      <div className="mb-4 truncate px-3 text-xs text-muted">{subtitle}</div>
    </div>
  );
}

export function PlainSelfBadgeCard({ name, roleLabel, ariaLabel, avatarSrc, domain, standing, emblem, level, verified }: SelfBadgeCardProps) {
  const { fill, ink } = badgeFill(standing);
  return (
    <div role="img" aria-label={ariaLabel} className="w-full overflow-hidden rounded-xl border border-border bg-surface text-left shadow-sm">
      <div className="truncate px-3 py-1.5 text-center text-[11px] font-semibold uppercase tracking-wide" style={{ background: fill, color: ink }}>
        {domain}
      </div>
      <div className="flex items-center gap-4 px-4 py-3">
        <div className="relative h-14 w-14 shrink-0">
          <img src={avatarSrc} alt="" width={56} height={56} className="h-full w-full rounded-lg" />
          {emblem && (
            <span className="absolute -right-2.5 -top-2.5">
              <PlainEmblem emblem={emblem} size={26} />
            </span>
          )}
          {verified && (
            <span className="absolute -left-2.5 -top-2.5 grid place-items-center" style={{ width: SELF_LEVEL_TILE, height: SELF_LEVEL_TILE }} data-self-verified>
              <svg width={SELF_LEVEL_TILE} height={SELF_LEVEL_TILE} overflow="visible" aria-hidden="true">
                {verified.glyph}
              </svg>
            </span>
          )}
          {level && (
            <span className="absolute -bottom-2.5 -left-2.5 grid place-items-center" style={{ width: SELF_LEVEL_TILE, height: SELF_LEVEL_TILE }} data-self-level>
              <svg width={SELF_LEVEL_TILE} height={SELF_LEVEL_TILE} overflow="visible" aria-hidden="true">
                {level.glyph}
              </svg>
            </span>
          )}
        </div>
        <div className="min-w-0">
          <div className="truncate text-base font-semibold text-text">{name}</div>
          <span className="mt-1 inline-block rounded-md px-2 py-0.5 text-xs font-semibold" style={{ background: fill, color: ink }}>
            {roleLabel}
          </span>
        </div>
      </div>
    </div>
  );
}
