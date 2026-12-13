// Your own badge at the top of each dashboard, drawn as a card.
import { useId } from 'react';
import { SELF_LEVEL_TILE, type SelfBadgeCardProps } from '../../art';
import { fitFont, mulberry32, seedFor, sketchyRect } from './sketch';
import { badgeFill } from '../../../components/badgeRole';
import { EmblemShapes, emblemSpec } from './Emblems';

const CARD_X = 10;
const CARD_Y = 3;
const CARD_W = 296;
const CARD_H = 134;
const HEADER_H = 28;

const EMBLEM_TILE = 34;

export function SelfBadgeCard({ name, roleLabel, ariaLabel, avatarSrc, domain, standing, emblem, level, verified, seed }: SelfBadgeCardProps) {
  const clipId = `self-badge-${useId().replace(/:/g, '')}`;
  const s = seedFor(seed);
  const mark = emblemSpec(emblem);

  const { fill, ink } = badgeFill(standing);

  const photoSize = 56;
  const photoX = 14;
  const photoY = HEADER_H + 10;

  const textX = photoX + photoSize + 16;
  const textW = CARD_W - textX - 16;
  const nameY = photoY + 24;

  const chipH = 24;
  const chipW = Math.min(textW, Math.max(84, roleLabel.length * 9 + 24));
  const chipY = photoY + photoSize - chipH;

  const domainText = domain.toUpperCase();
  const dividerY = photoY + photoSize + 10;

  const barRnd = mulberry32(960 + s);
  const bars: Array<{ x: number; y: number; w: number; h: number }> = [];
  const barY = dividerY + 6;
  let barX = 24;
  while (barX < CARD_W - 24) {
    const bw = 1.4 + barRnd() * 2;
    const bh = 9 + barRnd() * 9;
    bars.push({ x: barX, y: barY + (18 - bh), w: bw, h: bh });
    barX += bw + 2 + barRnd() * 2.5;
  }

  const card = (
    <svg
      viewBox="0 0 320 146"
      className="block w-full h-auto overflow-visible"
      role="img"
      aria-label={ariaLabel}
    >
      <path d={sketchyRect(CARD_W, CARD_H, 700 + s, 2)} transform={`translate(${CARD_X + 7},${CARD_Y + 7})`} fill="var(--color-border)" />

      <g transform={`translate(${CARD_X},${CARD_Y})`}>
        <path d={sketchyRect(CARD_W, CARD_H, 701 + s, 2.2)} transform="translate(0.8,0.6)" fill="none" stroke="var(--color-border)" strokeWidth={1.4} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
        <path d={sketchyRect(CARD_W, CARD_H, 702 + s, 1.8)} fill="var(--color-surface)" stroke="var(--color-border)" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />

        <rect x={4} y={4} width={CARD_W - 8} height={HEADER_H - 4} fill={fill} />
        <path d={`M 4,${HEADER_H} L ${CARD_W - 4},${HEADER_H}`} fill="none" stroke="var(--color-border)" strokeWidth={1.2} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
        <text x={CARD_W / 2} y={HEADER_H - 8} textAnchor="middle" fontFamily="var(--font-hand)" fontWeight={700} fontSize={fitFont(domainText, CARD_W - 32, 15)} fill={ink}>
          {domainText}
        </text>

        <g transform={`translate(${photoX},${photoY})`}>
          <path d={sketchyRect(photoSize, photoSize, 710 + s, 1.6)} transform="translate(4,4)" fill="var(--color-border)" />
          <path d={sketchyRect(photoSize, photoSize, 711 + s, 1.8)} transform="translate(0.6,0.5)" fill="none" stroke="var(--color-border)" strokeWidth={1.2} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
          <path d={sketchyRect(photoSize, photoSize, 712 + s, 1.4)} fill="var(--color-bg)" />
          <clipPath id={clipId}>
            <rect x={0} y={0} width={photoSize} height={photoSize} rx={4} />
          </clipPath>
          <image href={avatarSrc} x={-8} y={-8} width={photoSize + 16} height={photoSize + 16} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clipId})`} />
          <path d={sketchyRect(photoSize, photoSize, 712 + s, 1.4)} fill="none" stroke="var(--color-border)" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
          {mark && (
            <svg x={photoSize - 5 - EMBLEM_TILE / 2} y={5 - EMBLEM_TILE / 2} width={EMBLEM_TILE} height={EMBLEM_TILE} viewBox={mark.spec.viewBox} overflow="visible">
              <EmblemShapes spec={mark.spec} color={mark.color} secondaryColor={mark.secondaryColor} />
            </svg>
          )}
          {verified && (
            <svg x={-8} y={-8} width={SELF_LEVEL_TILE} height={SELF_LEVEL_TILE} overflow="visible" data-self-verified>
              {verified.glyph}
            </svg>
          )}
          {level && (
            <svg x={-8} y={photoSize - SELF_LEVEL_TILE + 8} width={SELF_LEVEL_TILE} height={SELF_LEVEL_TILE} overflow="visible" data-self-level>
              {level.glyph}
            </svg>
          )}
        </g>

        <text x={textX} y={nameY} fontFamily="var(--font-hand)" fontWeight={700} fontSize={fitFont(name, textW, 20)} fill="var(--color-text)">
          {name}
        </text>
        <g transform={`translate(${textX},${chipY})`}>
          <path d={sketchyRect(chipW, chipH, 720 + s, 1.2)} transform="translate(2.5,2.5)" fill="var(--color-border)" opacity={0.32} />
          <path d={sketchyRect(chipW, chipH, 721 + s, 1.2)} fill={fill} stroke="var(--color-border)" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
          <text x={chipW / 2} y={chipH / 2 + 5} textAnchor="middle" fontFamily="var(--font-hand)" fontWeight={700} fontSize={fitFont(roleLabel, chipW - 16, 15)} fill={ink}>
            {roleLabel}
          </text>
        </g>

        <path d={`M 24,${dividerY} L ${CARD_W - 24},${dividerY}`} fill="none" stroke="var(--color-border)" strokeWidth={1.3} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />

        {bars.map((b, i) => (
          <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} fill="var(--color-border)" opacity={0.75} />
        ))}
      </g>
    </svg>
  );

  return card;
}
