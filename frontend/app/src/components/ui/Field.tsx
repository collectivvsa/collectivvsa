// A label above a form control. Purely visual.
import type { ReactNode } from 'react';

interface FieldProps {
  label: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  labelClassName?: string;
}

const labelTextClass = 'font-mono text-text text-[11px] font-semibold tracking-[0.5px] uppercase block mb-1.5';

export function Field({ label, htmlFor, children, labelClassName = '' }: FieldProps) {
  if (htmlFor) {
    return (
      <label className="block mb-4" htmlFor={htmlFor}>
        <span className={`${labelTextClass} ${labelClassName}`}>{label}</span>
        {children}
      </label>
    );
  }

  return (
    <div className="block mb-4">
      <span className={`${labelTextClass} ${labelClassName}`}>{label}</span>
      {children}
    </div>
  );
}
