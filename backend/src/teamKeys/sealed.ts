// The form of a member's message to the organizing team when sealed in the browser: sealed once under a
// random key, which is wrapped to the team key's public half and to the member's own public key. The
// server checks only the form, and reads the team key epoch it names.
export const TEAM_SEALED_TEXT =
  '^(t1\\.[1-9][0-9]{0,8}\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22,}(\\.[A-Za-z0-9_-]{80,200}\\.[A-Za-z0-9_-]{40,120}){2}|t2\\.[1-9][0-9]{0,8}\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22,}(\\.[A-Za-z0-9_-]{80,200}\\.[A-Za-z0-9_-]{1451}\\.[A-Za-z0-9_-]{40,120}){2})$';

export const TEAM_SEALED_MAX = 14_500;

export function teamSealedEpoch(sealed: string): number | null {
  if (!new RegExp(TEAM_SEALED_TEXT).test(sealed)) return null;
  return Number(sealed.split('.')[1]);
}
