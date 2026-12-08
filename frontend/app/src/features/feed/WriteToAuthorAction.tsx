// "Write to" in a post's menu, on the organizers' dashboards only: opens the author's conversation with
// the organizing team, for an author the server lists to the team as having one to open.
import { useTranslation } from 'react-i18next';
import { PostActionButton } from './PostActionButton';
import { useLadderLevel } from '../ladder/ladderLevels';
import { useTeamThreadOpener } from '../teamThread/teamThreadOpener';

export function WriteToAuthorAction({ handle }: { handle: string | null }) {
  const { t } = useTranslation();
  const entry = useLadderLevel(handle);
  const open = useTeamThreadOpener();
  if (!handle || !entry?.teamThread || !open) return null;
  return (
    <PostActionButton
      action="write"
      mark="thread"
      fill="var(--mark-fill-slate)"
      label={t('ladder.writeAria', { username: entry.name })}
      tooltip={t('ladder.writeTooltip', { username: entry.name })}
      onClick={() => open({ handle, name: entry.name })}
    />
  );
}
