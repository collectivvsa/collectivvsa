// Keeps the create form in this tab's session storage while the organizer is away at Google or Microsoft:
// the title, employer domain and the other answers and boxes. It is cleared once read back or once the
// group is created, and ignored after 15 minutes.
const KEY = 'collectivvsa-create-resume';
const MAX_AGE_MS = 15 * 60 * 1000;

export interface CreateResume {
  title: string;
  domain: string;
  method: string;
  hasUnion: string;
  age: boolean;
  us: boolean;
  terms: boolean;
  codeIsEnough?: boolean;
  at: number;
}

export function rememberCreateForm(values: Omit<CreateResume, 'at'>): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...values, at: Date.now() }));
  } catch {
  }
}

export function hasCreateInFlight(): boolean {
  return readRaw() !== null;
}

export function takeCreateForm(): CreateResume | null {
  const found = readRaw();
  forgetCreateForm();
  return found;
}

export function forgetCreateForm(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
  }
}

function readRaw(): CreateResume | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CreateResume;
    if (typeof parsed?.at !== 'number' || Date.now() - parsed.at > MAX_AGE_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}
