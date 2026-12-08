// A button. Purely visual: what it does is set by the screen that uses it.
import type { ButtonHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

const BLOCK =
  'border-2 border-border shadow-[3px_3px_0_var(--color-border)] hover:-translate-x-px hover:-translate-y-px hover:shadow-[4px_4px_0_var(--color-border)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none';

const variantClasses: Record<ButtonVariant, string> = {
  primary: `bg-gold text-on-gold ${BLOCK}`,
  secondary: `bg-surface text-text ${BLOCK}`,
  danger: `bg-red text-white ${BLOCK}`,
  ghost: 'bg-transparent text-muted hover:text-text',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

export function Button({ variant = 'primary', className = '', disabled, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled}
      className={`font-body font-semibold text-sm px-[18px] py-2.5 rounded-md
        inline-flex items-center gap-2 transition-transform duration-100
        ${variantClasses[variant]}
        ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
        ${className}`}
    />
  );
}
