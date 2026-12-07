export const TEAM_SEALED_TEXT =
  '^t1\\.[1-9][0-9]{0,8}\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22,}\\.[A-Za-z0-9_-]{80,200}\\.[A-Za-z0-9_-]{40,120}\\.[A-Za-z0-9_-]{80,200}\\.[A-Za-z0-9_-]{40,120}$';

export const TEAM_SEALED_MAX = 11_500;

export function teamSealedEpoch(sealed: string): number | null {
  if (!new RegExp(TEAM_SEALED_TEXT).test(sealed)) return null;
  return Number(sealed.split('.')[1]);
}
