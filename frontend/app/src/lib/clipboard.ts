// Copies a secret (an organizer key, a recovery code or invite words) to the clipboard and clears it after
// a minute, when it can tell the clipboard still holds it. It reads the clipboard only where that is
// already allowed, never asking.
export const CLIPBOARD_CLEAR_MS = 60_000;

interface Pending {
  value: string;
  timer: ReturnType<typeof setTimeout>;
  interrupted: boolean;
  stop: () => void;
}

let pending: Pending | null = null;

function forget(): void {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending.stop();
  pending = null;
}

async function readAllowed(): Promise<boolean> {
  try {
    const status = await navigator.permissions?.query({ name: 'clipboard-read' as PermissionName });
    return status?.state === 'granted';
  } catch {
    return false;
  }
}

// Clears only if the page kept the focus: after checking the clipboard where reading is allowed, or else
// when nothing else was copied on the page in that minute.
async function clearIfStill(entry: Pending): Promise<void> {
  try {
    if (!document.hasFocus()) return;
    if (await readAllowed()) {
      if ((await navigator.clipboard.readText()) === entry.value) await navigator.clipboard.writeText('');
      return;
    }
    if (!entry.interrupted) await navigator.clipboard.writeText('');
  } catch {
  }
}

export async function copySecret(value: string): Promise<boolean> {
  try {
    if (!navigator.clipboard) return false;
    await navigator.clipboard.writeText(value);
  } catch {
    return false;
  }
  forget();
  const entry: Pending = {
    value,
    interrupted: false,
    stop: () => {
      window.removeEventListener('blur', interrupt);
      document.removeEventListener('copy', interrupt);
      document.removeEventListener('cut', interrupt);
    },
    timer: setTimeout(() => {
      forget();
      void clearIfStill(entry);
    }, CLIPBOARD_CLEAR_MS),
  };
  function interrupt() {
    entry.interrupted = true;
  }
  window.addEventListener('blur', interrupt);
  document.addEventListener('copy', interrupt);
  document.addEventListener('cut', interrupt);
  pending = entry;
  return true;
}
