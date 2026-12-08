// A member's or organizer's notification settings as the web server returns them: whether email and
// phone are on, whether the address also gets updates, and the language. Never the address or number.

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
