// The plain theme's member avatars: each stored avatar key drawn in the browser as emoji on its colour,
// with no image files.
import { EMBLEM_COLOR_HEX, type EmblemColor } from '../../components/emblemKeys';
import { AVATAR_ANIMALS, AVATAR_COLORS, AVATAR_OCCUPATIONS, HIDDEN_USER_AVATAR, parseAvatar } from '../../components/avatarKeys';

export const ANIMAL_EMOJI: Record<(typeof AVATAR_ANIMALS)[number], string> = {
  bear: '🐻',
  cat: '🐱',
  dog: '🐶',
  fox: '🦊',
  lion: '🦁',
  owl: '🦉',
  panda: '🐼',
  penguin: '🐧',
  rabbit: '🐰',
};

export const TRADE_EMOJI: Record<(typeof AVATAR_OCCUPATIONS)[number], string> = {
  artist: '🎨',
  chef: '🍳',
  construction: '🏗️',
  doctor: '🩺',
  farmer: '🌾',
  pilot: '✈️',
  scientist: '🔬',
  teacher: '📚',
};

const COLOR_HEX: Record<(typeof AVATAR_COLORS)[number], string> = EMBLEM_COLOR_HEX as Record<EmblemColor, string>;

const FONT = "'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif";

function tile(fill: string, main: string, corner: string | null): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">` +
    `<rect x="2" y="2" width="96" height="96" rx="20" fill="${fill}"/>` +
    `<text x="50" y="56" text-anchor="middle" dominant-baseline="middle" font-size="58" font-family="${FONT}">${main}</text>` +
    (corner
      ? `<circle cx="77" cy="77" r="18" fill="#ffffff" fill-opacity="0.9"/>` +
        `<text x="77" y="79" text-anchor="middle" dominant-baseline="middle" font-size="22" font-family="${FONT}">${corner}</text>`
      : '') +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const cache = new Map<string, string>();

export function plainAvatarSrc(key: string): string {
  const hit = cache.get(key);
  if (hit) return hit;
  const src =
    key === HIDDEN_USER_AVATAR
      ? tile('#9aa0a6', '🦝', null)
      : (() => {
          const { animal, occupation, color } = parseAvatar(key);
          return tile(
            COLOR_HEX[color as (typeof AVATAR_COLORS)[number]],
            ANIMAL_EMOJI[animal as (typeof AVATAR_ANIMALS)[number]],
            TRADE_EMOJI[occupation as (typeof AVATAR_OCCUPATIONS)[number]],
          );
        })();
  cache.set(key, src);
  return src;
}
