// A warning mark that explains itself when tapped. One tone is for what an employer could notice, the
// other for who could join the group.
import type { ReactNode } from 'react';
import { Mark } from './marks';
import { Tip } from './ui/Tip';

export function WarningTip({ tone, heading, line }: { tone: 'employer' | 'outsiders'; heading: string; line: string }) {
  return (
    <Tip
      trigger={<Mark name="warning" className="h-[18px] w-auto" {...(tone === 'outsiders' ? { fill: 'var(--color-red)' } : {})} />}
      triggerLabel={heading}
      triggerClassName="mark-lift inline-flex align-[-3px] ml-1.5 border-0 bg-transparent p-0 cursor-pointer"
      heading={heading}
      lines={[line]}
    />
  );
}

export function WithWarning({ text, warning }: { text: string; warning?: ReactNode }) {
  if (!warning) return <>{text}</>;
  const cut = Math.max(0, text.search(/\S+\s*$/));
  return (
    <>
      {text.slice(0, cut)}
      <span className="whitespace-nowrap">
        {text.slice(cut).trimEnd()}
        {warning}
      </span>
    </>
  );
}
