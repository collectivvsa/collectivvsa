// The shell of the Union tab's drive section, drawn by the active theme, with the note on staying
// anonymous.
import { AnonymityArcNote } from '../../components/AnonymityArcNote';
import type { ClipboardCardProps } from '../../themes/art';
import { useActiveTheme } from '../../themes/store';

export function ClipboardCard(props: Omit<ClipboardCardProps, 'arcNote'>) {
  const { art } = useActiveTheme();
  return <art.ClipboardCard {...props} arcNote={<AnonymityArcNote />} />;
}
