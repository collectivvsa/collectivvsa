// The ways back into an account after a lost password, listed under one question on the sign-in screens.
// Each option opens its own form, and this list sends nothing.
export interface RecoverOption {
  label: string;
  onClick: () => void;
  note?: string;
}

export function RecoverOptions({ prompt, options }: { prompt: string; options: RecoverOption[] }) {
  return (
    <div className="mt-5 text-[13px]">
      <p className="text-muted">{prompt}</p>
      <ul className="mt-2 flex flex-col gap-2">
        {options.map((option) => (
          <li key={option.label}>
            <button
              type="button"
              onClick={option.onClick}
              className="cursor-pointer border-0 bg-transparent p-0 text-left text-teal underline"
            >
              {option.label}
            </button>
            {option.note && <p className="mt-1 text-[12px] leading-relaxed text-muted">{option.note}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
