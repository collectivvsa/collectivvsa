// The avatars a member may choose, each an animal, an occupation and a color. The server accepts only
// these names.
export const AVATAR_ANIMALS = ['bear', 'cat', 'dog', 'fox', 'lion', 'owl', 'panda', 'penguin', 'rabbit'] as const;
export const AVATAR_OCCUPATIONS = ['artist', 'chef', 'construction', 'doctor', 'farmer', 'pilot', 'scientist', 'teacher'] as const;
export const AVATAR_COLORS = ['blue', 'cyan', 'lemon', 'lime', 'magenta', 'orange', 'red', 'scarlet', 'violet'] as const;

export const DEFAULT_AVATAR = 'cat-teacher-blue';

// The one face every member is shown with in the support chat with the operators, in place of their own
// avatar.
export const HIDDEN_USER_AVATAR = 'hidden-user';
export const SPECIAL_AVATARS: ReadonlySet<string> = new Set<string>([HIDDEN_USER_AVATAR]);

export type AvatarParts = { animal: string; occupation: string; color: string };

export function parseAvatar(key: string): AvatarParts {
  const [animal, occupation, color] = (key ?? '').split('-');
  const valid =
    (AVATAR_ANIMALS as readonly string[]).includes(animal) &&
    (AVATAR_OCCUPATIONS as readonly string[]).includes(occupation) &&
    (AVATAR_COLORS as readonly string[]).includes(color);
  return valid ? { animal, occupation, color } : parseAvatar(DEFAULT_AVATAR);
}

export function composeAvatar({ animal, occupation, color }: AvatarParts): string {
  return `${animal}-${occupation}-${color}`;
}

export function isValidAvatar(key: string): boolean {
  return composeAvatar(parseAvatar(key)) === key;
}

export function avatarKey(key: string): string {
  return SPECIAL_AVATARS.has(key) ? key : composeAvatar(parseAvatar(key));
}
