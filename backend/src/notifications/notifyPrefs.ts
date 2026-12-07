export interface NotifyPrefsState {
  email: boolean;
  emailDigests: boolean;
  phone: boolean;
  lang: string | null;
}

export const NOTIFY_PREFS_OFF: NotifyPrefsState = {
  email: false,
  emailDigests: true,
  phone: false,
  lang: null,
};
