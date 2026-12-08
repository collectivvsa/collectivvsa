// The avatars a member may choose, each named by an animal, an occupation and a colour. Only these names
// are accepted.
export const AVATAR_ANIMALS = ['bear', 'cat', 'dog', 'fox', 'lion', 'owl', 'panda', 'penguin', 'rabbit'] as const;
export const AVATAR_OCCUPATIONS = ['artist', 'chef', 'construction', 'doctor', 'farmer', 'pilot', 'scientist', 'teacher'] as const;
export const AVATAR_COLORS = ['blue', 'cyan', 'lemon', 'lime', 'magenta', 'orange', 'red', 'scarlet', 'violet'] as const;

export const AVATAR_KEYS: string[] = AVATAR_ANIMALS.flatMap((animal) =>
  AVATAR_OCCUPATIONS.flatMap((occupation) => AVATAR_COLORS.map((color) => `${animal}-${occupation}-${color}`)),
);

export const DEFAULT_AVATAR = 'cat-teacher-blue';
