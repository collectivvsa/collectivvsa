// Shows avatars and the picker a member uses to choose theirs.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Emblem, parseEmblem } from './emblems';
import { useActiveTheme, getActiveTheme } from '../themes/store';
import {
  AVATAR_ANIMALS,
  AVATAR_COLORS,
  AVATAR_OCCUPATIONS,
  avatarKey as themeAvatarKey,
  composeAvatar as compose,
  parseAvatar,
} from './avatarKeys';
import { API_BASE_URL } from '../api/client';

// An operator's own uploaded avatar for the support chat is fetched from the server. Every other avatar is
// a picture that comes with the app.
export function avatarSrc(key: string, cacheBust?: string | number): string {
  if (key?.startsWith('custom:')) {
    const url = `${API_BASE_URL}/support-avatar/${encodeURIComponent(key.slice('custom:'.length))}.png`;
    return cacheBust ? `${url}?v=${encodeURIComponent(String(cacheBust))}` : url;
  }
  return getActiveTheme().avatarSrc(themeAvatarKey(key));
}

export function Avatar({
  avatarKey,
  size = 40,
  className = '',
  emblem = null,
  loading,
  cacheBust,
  lowerLeft,
  upperLeft,
}: {
  avatarKey: string;
  size?: number;
  className?: string;
  emblem?: string | null;
  lowerLeft?: ReactNode;
  upperLeft?: ReactNode;
  cacheBust?: string | number;
  loading?: 'lazy' | 'eager';
}) {
  useActiveTheme();
  const img = (
    <img
      src={avatarSrc(avatarKey, cacheBust)}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      loading={loading}
      className={`shrink-0 ${className}`}
      style={{ width: size, height: size }}
    />
  );
  const hasEmblem = Boolean(parseEmblem(emblem));
  if (!hasEmblem && !lowerLeft && !upperLeft) return img;
  const badge = Math.max(20, Math.round(size * 0.62));
  const corner = Math.max(20, Math.round(size * 0.58));
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {img}
      {hasEmblem && (
        <span
          className="absolute grid place-items-center leading-none"
          style={{ width: badge, height: badge, top: -badge * 0.28, right: -badge * 0.28 }}
          aria-hidden="true"
        >
          <Emblem emblem={emblem} size={badge} />
        </span>
      )}
      {upperLeft && (
        <span
          className="absolute z-[1] grid place-items-center leading-none"
          style={{ width: corner, height: corner, top: -corner * 0.3, left: -corner * 0.4 }}
        >
          {upperLeft}
        </span>
      )}
      {lowerLeft && (
        <span
          className="absolute z-[1] grid place-items-center leading-none"
          style={{ width: corner, height: corner, bottom: -corner * 0.1, left: -corner * 0.4 }}
        >
          {lowerLeft}
        </span>
      )}
    </span>
  );
}

function AxisRow({
  label,
  options,
  selected,
  keyFor,
  nameFor,
  onPick,
  disabled,
}: {
  label: string;
  options: readonly string[];
  selected: string;
  keyFor: (option: string) => string;
  nameFor: (option: string) => string;
  onPick: (option: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="mb-3">
      <div className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">{label}</div>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
        {options.map((option) => {
          const isSelected = option === selected;
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={isSelected}
              aria-label={nameFor(option)}
              title={nameFor(option)}
              disabled={disabled}
              onClick={() => onPick(option)}
              className={`rounded-md p-0.5 border-2 cursor-pointer disabled:opacity-50 ${
                isSelected ? 'border-gold' : 'border-transparent hover:border-border'
              }`}
            >
              <Avatar avatarKey={keyFor(option)} size={36} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

// The picker hands each choice to the screen around it, which decides when to save.
export function AvatarPicker({
  value,
  onSelect,
  disabled,
}: {
  value: string;
  onSelect: (key: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { animal, occupation, color } = parseAvatar(value);

  return (
    <div>
      <AxisRow
        label={t('avatar.animal')}
        options={AVATAR_ANIMALS}
        nameFor={(a) => t(`avatar.animals.${a}`)}
        selected={animal}
        keyFor={(a) => compose({ animal: a, occupation, color })}
        onPick={(a) => onSelect(compose({ animal: a, occupation, color }))}
        disabled={disabled}
      />
      <AxisRow
        label={t('avatar.trade')}
        options={AVATAR_OCCUPATIONS}
        nameFor={(o) => t(`avatar.trades.${o}`)}
        selected={occupation}
        keyFor={(o) => compose({ animal, occupation: o, color })}
        onPick={(o) => onSelect(compose({ animal, occupation: o, color }))}
        disabled={disabled}
      />
      <AxisRow
        label={t('avatar.color')}
        options={AVATAR_COLORS}
        nameFor={(c) => t(`avatar.colors.${c}`)}
        selected={color}
        keyFor={(c) => compose({ animal, occupation, color: c })}
        onPick={(c) => onSelect(compose({ animal, occupation, color: c }))}
        disabled={disabled}
      />
    </div>
  );
}

export {
  AVATAR_ANIMALS,
  AVATAR_COLORS,
  AVATAR_OCCUPATIONS,
  DEFAULT_AVATAR,
  HIDDEN_USER_AVATAR,
  isValidAvatar,
} from './avatarKeys';
