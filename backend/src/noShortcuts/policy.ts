export const NO_SHORTCUTS_POLICY_VERSION = '2026-10-27';

export function policyDescribesNoShortcuts(policyVersion: string): boolean {
  return !policyVersion.startsWith('draft-') && policyVersion >= NO_SHORTCUTS_POLICY_VERSION;
}

