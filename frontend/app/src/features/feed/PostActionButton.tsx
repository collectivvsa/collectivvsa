// One action in a post's menu. Visual only.
import { NoteMark, type NoteMarkName } from '../../components/noteMarks';
import { POST_ACTION_ORDER, type PostAction } from './postActionOrder';

export function PostActionButton({
  action,
  mark,
  fill,
  secondaryFill,
  tertiaryFill,
  label,
  tooltip,
  onClick,
  disabled,
}: {
  action: PostAction;
  mark: NoteMarkName;
  fill: string;
  secondaryFill?: string;
  tertiaryFill?: string;
  label: string;
  tooltip: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={tooltip}
      className={`${POST_ACTION_ORDER[action]} mark-host inline-flex items-center gap-1 bg-transparent border-none text-muted text-xs cursor-pointer hover:text-text px-0 disabled:opacity-50`}
    >
      <NoteMark
        name={mark}
        className="mark-lit shrink-0"
        fill={fill}
        secondaryFill={secondaryFill}
        tertiaryFill={tertiaryFill}
        shadow="var(--mark-shadow)"
        size={30}
      />
      {label}
    </button>
  );
}

export const EDIT_MARK = {
  mark: 'edit',
  fill: 'var(--mark-fill-gold)',
  secondaryFill: 'var(--mark-fill-slate)',
  tertiaryFill: 'var(--color-red)',
} as const;

export const DELETE_MARK = { mark: 'trash', fill: 'var(--mark-fill-coral)' } as const;
