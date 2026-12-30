// A pop-up box over the page. Its full-screen form hides everything behind it, for screens such as the
// in-app scanner where the page behind must not be seen.
import { useEffect, useRef } from 'react';
import type { MouseEvent, ReactNode } from 'react';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  maxWidthClass?: string;
  dismissOnBackdrop?: boolean;
  fullScreen?: boolean;
  topRow?: ReactNode;
  scrollKey?: string;
}

export function Dialog({ open, onClose, children, maxWidthClass = 'max-w-md', dismissOnBackdrop = false, fullScreen = false, topRow, scrollKey }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  function handleClick(e: MouseEvent<HTMLDialogElement>) {
    if (!dismissOnBackdrop) return;
    const dialog = ref.current;
    if (!dialog || e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) onClose();
  }

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      const preFocused = dialog.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
      dialog.showModal();
      const requested = preFocused ?? dialog.querySelector<HTMLElement>('[autofocus]');
      (requested ?? dialog).focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      onClose={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onClick={handleClick}
      className={
        fullScreen
          ? 'm-0 h-full w-full max-h-none max-w-none bg-bg p-4 overflow-visible whitespace-normal break-words text-text focus:outline-none backdrop:bg-bg'
          : `m-auto bg-surface border-2 border-border rounded-md shadow-[6px_6px_0_var(--color-border)] ${topRow ? 'p-4 sm:p-6' : 'p-6'} ${maxWidthClass} w-[calc(100%-2rem)] max-h-[85vh] overflow-visible whitespace-normal break-words text-text focus:outline-none backdrop:bg-black/60`
      }
    >
      {open && !topRow && <div className={fullScreen ? 'h-full overflow-y-auto' : 'max-h-[calc(85vh-3rem)] overflow-y-auto'}>{children}</div>}
      {open && topRow && (
        <div className="flex max-h-[calc(85vh-3rem-4px)] flex-col">
          <div className="relative z-10 shrink-0 pb-2 after:pointer-events-none after:absolute after:-inset-x-3 after:top-full after:h-3 after:bg-linear-to-b after:from-surface after:to-transparent">
            {topRow}
          </div>
          <div key={scrollKey} className="-mx-3 -mb-4 min-h-0 overflow-y-auto overscroll-contain px-3 pt-3 pb-4 sm:-mb-6 sm:pb-6">
            {children}
          </div>
        </div>
      )}
    </dialog>
  );
}
