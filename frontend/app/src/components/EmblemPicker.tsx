// The shape and color picker for an organizer's or co-organizer's emblem, in their Settings. It hands the
// choice to the screen around it and sends nothing itself.
import { useTranslation } from 'react-i18next';
import { Mark } from '../components/marks';
import {
  DEFAULT_EMBLEM,
  DEFAULT_EMBLEM_COLOR,
  Emblem,
  EMBLEM_COLORS,
  EMBLEM_COLOR_HEX,
  ORGANIZER_EMBLEMS,
  formatEmblem,
  type EmblemColor,
  type OrganizerEmblem,
  parseEmblem,
} from './emblems';

export function EmblemPicker({
  value,
  onChange,
  disabled = false,
  hint,
}: {
  value: string | null | undefined;
  onChange: (next: string) => void;
  disabled?: boolean;
  hint: string;
}) {
  const { t } = useTranslation();
  const parsed = parseEmblem(value);
  const current =
    parsed &&
    (ORGANIZER_EMBLEMS as readonly string[]).includes(parsed.shape) &&
    (EMBLEM_COLORS as readonly string[]).includes(parsed.color)
      ? { shape: parsed.shape as OrganizerEmblem, color: parsed.color as EmblemColor }
      : { shape: DEFAULT_EMBLEM, color: DEFAULT_EMBLEM_COLOR };

  return (
    <div>
      <div className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">{t('emblem.label')}</div>
      <p className="text-muted text-xs mb-2 leading-snug">{hint}</p>

      <div role="radiogroup" aria-label={t('emblem.label')} className="flex flex-wrap gap-1">
        {ORGANIZER_EMBLEMS.map((shape) => {
          const selected = current.shape === shape;
          return (
            <button
              key={shape}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={t(`emblem.names.${shape}`)}
              title={t(`emblem.names.${shape}`)}
              disabled={disabled}
              onClick={() => onChange(formatEmblem(shape, current.color))}
              className={`h-8 w-8 shrink-0 grid place-items-center rounded-sm border-2 cursor-pointer disabled:opacity-50 ${
                selected ? 'border-gold bg-gold/10' : 'border-transparent hover:border-border'
              }`}
            >
              <Emblem emblem={formatEmblem(shape, current.color)} size={26} />
            </button>
          );
        })}
      </div>

      <div className="font-body text-muted text-xs tracking-[0.4px] uppercase mt-4 mb-1.5">
        {t('emblem.colorLabel')}
      </div>
      <div role="radiogroup" aria-label={t('emblem.colorLabel')} className="flex flex-wrap gap-1">
        {EMBLEM_COLORS.map((color) => {
          const selected = current.color === color;
          return (
            <button
              key={color}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={t(`emblem.colors.${color}`)}
              title={t(`emblem.colors.${color}`)}
              disabled={disabled}
              onClick={() => onChange(formatEmblem(current.shape, color))}
              className={`h-8 w-8 shrink-0 grid place-items-center rounded-sm border-2 cursor-pointer disabled:opacity-50 ${
                selected ? 'border-gold bg-gold/10' : 'border-transparent hover:border-border'
              }`}
            >
              <span
                className="h-5 w-5 rounded-sm border-2 border-border grid place-items-center"
                style={{ background: EMBLEM_COLOR_HEX[color] }}
                aria-hidden="true"
              >
                {selected && <Mark name="check" className="h-4 w-auto" fill="var(--color-green)" />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
