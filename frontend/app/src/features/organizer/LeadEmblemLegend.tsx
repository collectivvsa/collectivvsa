// A line on the member lists saying that the emblem on a badge marks an organizer or co-organizer, drawn
// with up to five of this group's own emblems. Every member already sees those emblems on the organizers'
// badges.
import { useTranslation } from 'react-i18next';
import { DEFAULT_EMBLEM, DEFAULT_EMBLEM_COLOR, Emblem, formatEmblem, parseEmblem } from '../../components/emblems';

export const LEGEND_EMBLEMS = 5;

export function LeadEmblemLegend({ emblems }: { emblems: (string | null | undefined)[] }) {
  const { t } = useTranslation();
  const drawn = emblems.map((e) => e ?? formatEmblem(DEFAULT_EMBLEM, DEFAULT_EMBLEM_COLOR)).filter((e) => parseEmblem(e) !== null);
  const shown = [...new Set(drawn)].slice(0, LEGEND_EMBLEMS);
  if (shown.length === 0) return null;
  return (
    <p className="mb-4 flex items-center gap-2 text-[13px]" data-testid="lead-emblem-legend">
      <span className="inline-flex shrink-0 items-center gap-1.5 leading-none">
        {shown.map((e) => (
          <Emblem key={e} emblem={e} size={22} />
        ))}
      </span>
      <span>{t('emblem.legend')}</span>
    </p>
  );
}
