// The composer's choice of one label for a message, such as "A win for the group".
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { PostLabel } from '../../api/types';
import { ApiError } from '../../api/client';
import { postLabelBinding } from '../../crypto/postLabel';
import { sealText } from '../../crypto/postText';
import { SEALING_AUTHOR_UNKNOWN, sealingKeys } from './sealedComposer';

export type ChosenLabel = 'management' | PostLabel | null;

const CHOICES: { value: Exclude<ChosenLabel, null>; label: string; hint: string }[] = [
  { value: 'management', label: 'feed.managementLabel', hint: 'feed.managementHint' },
  { value: 'win', label: 'feed.winLabel', hint: 'feed.winHint' },
  { value: 'whyIn', label: 'feed.whyInLabel', hint: 'feed.whyInHint' },
];

// The label is sealed with the group key under the message's author and thread, and sent with every feed
// message, empty for none, so the server cannot tell which messages carry one.
export async function labelBody(
  initiativeId: string,
  label: ChosenLabel,
  author: string | null,
  replyToId?: string,
): Promise<{ labelSealed: string }> {
  if (author === null) throw new ApiError(409, SEALING_AUTHOR_UNKNOWN);
  const binding = postLabelBinding(author, replyToId ?? '');
  return { labelSealed: await sealText(sealingKeys(initiativeId, 'all'), { initiativeId, purpose: 'post-label', channel: 'all', binding }, label ?? '') };
}

export function PostLabelChoice({ value, onChange }: { value: ChosenLabel; onChange: (label: ChosenLabel) => void }) {
  const { t } = useTranslation();
  const headingId = useId();
  const hintId = useId();
  return (
    <div className="mt-2 flex flex-col gap-1" role="group" aria-labelledby={headingId} data-testid="post-label-choice">
      <div id={headingId} className="text-muted text-[12px] font-medium">
        {t('feed.labelHeading')}
      </div>
      {CHOICES.map((c) => (
        <div key={c.value}>
          <label className="flex items-start gap-2 text-muted text-[13px]">
            <input
              type="checkbox"
              className="mt-0.5 shrink-0"
              checked={value === c.value}
              onChange={(e) => onChange(e.target.checked ? c.value : null)}
              aria-describedby={value === c.value ? hintId : undefined}
            />
            <span className="min-w-0">{t(c.label)}</span>
          </label>
          {value === c.value && (
            <p id={hintId} className="text-muted text-[11px] mt-0.5 pl-6">
              {t(c.hint)}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
