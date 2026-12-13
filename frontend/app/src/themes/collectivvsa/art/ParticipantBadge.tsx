// A member's badge on the member lists: avatar, name, standing and, for the organizing team, the emblem.
import { useId } from 'react';
import type { ParticipantBadgeProps } from '../../art';
import { fitFont, mulberry32, seedFor, sketchyRect } from './sketch';
import { badgeFill } from '../../../components/badgeRole';
import { EmblemShapes, emblemSpec } from './Emblems';

const CARD_X = 10;
const CARD_Y = 54;
const CARD_W = 200;
const CARD_H = 270;
const HEADER_H = 50;

const EMBLEM_TILE = 46;
const LEVEL_TILE = 38;

export function ParticipantBadge({
  username,
  subtitle,
  ariaLabel,
  avatarSrc,
  domain,
  muted,
  mutedLabel: mutedText,
  emblem,
  standing,
  level,
  verified,
  seed,
}: ParticipantBadgeProps) {
  const clipId = `badge-photo-${useId().replace(/:/g, '')}`;
  const s = seedFor(seed);
  const mutedLabel = mutedText.toUpperCase();
  const mutedFont = Math.max(11, Math.min(24, 114 / (mutedLabel.length * 0.82)));
  const { fill, ink } = badgeFill(standing);
  const mark = emblemSpec(emblem);

  const photoSize = 84;
  const photoX = (CARD_W - photoSize) / 2;
  const photoY = HEADER_H + 22;

  const nameY = photoY + photoSize + 34;
  const subtitleY = photoY + photoSize + 56;
  const dividerY = photoY + photoSize + 72;

  const domainText = domain.toUpperCase();

  const barRnd = mulberry32(960 + s);
  const bars: Array<{ x: number; y: number; w: number; h: number }> = [];
  const barY = dividerY + 18;
  let barX = 30;
  while (barX < CARD_W - 30) {
    const bw = 1.4 + barRnd() * 2;
    const bh = 16 + barRnd() * 10;
    bars.push({ x: barX, y: barY + (24 - bh), w: bw, h: bh });
    barX += bw + 2 + barRnd() * 2.5;
  }

  const holeW = 30;
  const holeH = 10;
  const holeX = CARD_X + (CARD_W - holeW) / 2;
  const holeY = CARD_Y + 12;

  return (
    <svg
      viewBox="0 0 220 340"
      className="block w-full h-auto overflow-visible"
      role="img"
      aria-label={ariaLabel}
    >
      <path d={sketchyRect(CARD_W, CARD_H, 900 + s, 2)} transform={`translate(${CARD_X + 7},${CARD_Y + 7})`} fill="var(--color-border)" />

      <g transform={`translate(${CARD_X},${CARD_Y})`}>
        <path d={sketchyRect(CARD_W, CARD_H, 901 + s, 2.2)} transform="translate(0.8,0.6)" fill="none" stroke="var(--color-border)" strokeWidth={1.4} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
        <path d={sketchyRect(CARD_W, CARD_H, 902 + s, 1.8)} fill="var(--color-surface)" stroke="var(--color-border)" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />

        <rect x={4} y={4} width={CARD_W - 8} height={HEADER_H - 4} fill={fill} />
        <path d={`M 4,${HEADER_H} L ${CARD_W - 4},${HEADER_H}`} fill="none" stroke="var(--color-border)" strokeWidth={1.2} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
        <text x={CARD_W / 2} y={HEADER_H / 2 + 6} textAnchor="middle" fontFamily="var(--font-hand)" fontWeight={700} fontSize={fitFont(domainText, CARD_W - 24, 18)} fill={ink}>
          {domainText}
        </text>

        <g transform={`translate(${photoX},${photoY})`}>
          <path d={sketchyRect(photoSize, photoSize, 910 + s, 1.6)} transform="translate(4,4)" fill="var(--color-border)" />
          <path d={sketchyRect(photoSize, photoSize, 911 + s, 1.8)} transform="translate(0.6,0.5)" fill="none" stroke="var(--color-border)" strokeWidth={1.2} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
          <path d={sketchyRect(photoSize, photoSize, 912 + s, 1.4)} fill="var(--color-bg)" />
          <clipPath id={clipId}>
            <rect x={0} y={0} width={photoSize} height={photoSize} rx={4} />
          </clipPath>
          <image
            href={avatarSrc}
            x={-10}
            y={-10}
            width={photoSize + 20}
            height={photoSize + 20}
            preserveAspectRatio="xMidYMid slice"
            clipPath={`url(#${clipId})`}
            opacity={muted ? 0.4 : 1}
            style={muted ? { filter: 'grayscale(1)' } : undefined}
          />
          <path d={sketchyRect(photoSize, photoSize, 912 + s, 1.4)} fill="none" stroke="var(--color-border)" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
          {mark && (
            <svg
              x={photoSize - 6 - EMBLEM_TILE / 2}
              y={6 - EMBLEM_TILE / 2}
              width={EMBLEM_TILE}
              height={EMBLEM_TILE}
              viewBox={mark.spec.viewBox}
              overflow="visible"
            >
              <EmblemShapes spec={mark.spec} color={mark.color} secondaryColor={mark.secondaryColor} />
            </svg>
          )}
          {verified && (
            <svg x={-10} y={-10} width={LEVEL_TILE} height={LEVEL_TILE} overflow="visible" data-verified>
              <title>{verified.label}</title>
              {verified.glyph(LEVEL_TILE)}
            </svg>
          )}
          {level && (
            <svg x={-10} y={photoSize - LEVEL_TILE + 10} width={LEVEL_TILE} height={LEVEL_TILE} overflow="visible" data-level={level.level}>
              <title>{level.label}</title>
              {level.glyph(LEVEL_TILE)}
            </svg>
          )}
        </g>

        <text x={CARD_W / 2} y={nameY} textAnchor="middle" fontFamily="var(--font-hand)" fontWeight={700} fontSize={fitFont(username, CARD_W - 24, 20)} fill="var(--color-text)">
          {username}
        </text>
        <text x={CARD_W / 2} y={subtitleY} textAnchor="middle" fontFamily="var(--font-hand)" fontWeight={400} fontSize={fitFont(subtitle, CARD_W - 24, 15)} fill="var(--color-muted)">
          {subtitle}
        </text>

        <path d={`M 24,${dividerY} L ${CARD_W - 24},${dividerY}`} fill="none" stroke="var(--color-border)" strokeWidth={1.3} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />

        {bars.map((b, i) => (
          <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} fill="var(--color-border)" opacity={0.75} />
        ))}

        {muted && (
          <g transform={`translate(${CARD_W / 2},${photoY + photoSize / 2}) rotate(-13)`}>
            <path d={sketchyRect(128, 40, 989 + s, 1.6)} transform="translate(-64,-20) translate(2.5,2.5)" fill="var(--color-border)" opacity={0.3} />
            <path d={sketchyRect(128, 40, 990 + s, 1.6)} transform="translate(-64,-20)" fill="var(--color-red)" stroke="var(--color-border)" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
            <text x={0} y={8} textAnchor="middle" fontFamily="var(--font-hand)" fontWeight={700} fontSize={mutedFont} letterSpacing={2} fill="var(--color-on-gold)">
              {mutedLabel}
            </text>
          </g>
        )}
      </g>

      <g transform={`translate(${holeX},${holeY})`}>
        <path d={sketchyRect(holeW, holeH, 970 + s, 1.2)} transform="translate(0.5,0.4)" fill="none" stroke="var(--color-border)" strokeWidth={1.1} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
        <path d={sketchyRect(holeW, holeH, 971 + s, 1)} fill="var(--color-bg)" stroke="var(--color-border)" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
      </g>

      <g transform={`translate(${CARD_X + CARD_W / 2},${CARD_Y - 26})`}>
        <path d={sketchyRect(44, 22, 980 + s, 1.4)} transform="translate(-18,3)" fill="var(--color-border)" />
        <path d={sketchyRect(44, 22, 981 + s, 1.6)} transform="translate(-19.3,-0.5)" fill="none" stroke="var(--color-border)" strokeWidth={1.3} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
        <path d={sketchyRect(44, 22, 982 + s, 1.2)} transform="translate(-20,-1)" fill="#9AA0A6" stroke="var(--color-border)" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
      </g>
    </svg>
  );
}
