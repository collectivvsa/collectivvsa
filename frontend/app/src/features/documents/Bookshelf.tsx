// The Documents tab's documents, drawn by the active theme, with a check on each document shared only with
// the members verified in person and the organizing team.
import { useTranslation } from 'react-i18next';
import type { BookshelfProps } from '../../themes/art';
import { useActiveTheme } from '../../themes/store';
import { VerifiedMark, VerifiedOnlyTip } from '../verified/verified';

export function Bookshelf(props: Omit<BookshelfProps, 'verifiedCheck'>) {
  const { t } = useTranslation();
  const { art } = useActiveTheme();
  const verifiedCheck = (size: number, rotate: number) => (
    <VerifiedOnlyTip line={t('documents.verifiedOnlyNote')} wrapClassName="block h-full w-full" triggerClassName="block h-full w-full">
      <svg viewBox={`0 0 ${size} ${size}`} className="block h-full w-full" overflow="visible" aria-hidden="true" data-verified data-testid="book-verified-check">
        <g transform={`rotate(${rotate}, ${size / 2}, ${size / 2})`}>
          <VerifiedMark size={size} />
        </g>
      </svg>
    </VerifiedOnlyTip>
  );
  return <art.Bookshelf {...props} verifiedCheck={verifiedCheck} />;
}
