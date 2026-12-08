// The policy edition that first describes the organizing features. A write that starts one of them is
// refused under an older edition.
export const NO_SHORTCUTS_POLICY_VERSION = '2026-10-27';

export function policyDescribesNoShortcuts(policyVersion: string): boolean {
  return !policyVersion.startsWith('draft-') && policyVersion >= NO_SHORTCUTS_POLICY_VERSION;
}

