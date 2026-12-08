// A text box. It sends nothing itself: the form it sits in decides what is sent.
import { forwardRef } from 'react';
import type { InputHTMLAttributes } from 'react';

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function TextInput({ className = '', ...props }, ref) {
    return (
      <input
        ref={ref}
        {...props}
        className={`font-body bg-bg border-2 border-border text-text w-full px-3 py-2.5 rounded-md text-sm
          outline-none focus:border-gold focus:shadow-[2px_2px_0_var(--color-gold)] ${className}`}
      />
    );
  },
);
