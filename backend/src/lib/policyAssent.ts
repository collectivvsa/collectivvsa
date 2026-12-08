// Checks the three things a client claims when someone accepts the terms: the version, the SHA-256 of the
// text shown, and its language. All three must be present and match what is in force, or the acceptance
// is refused.
import type { Config } from '../config.js';
import { POLICY_LANGUAGE_DEFAULT } from '../config.js';

export interface PolicyAssentClaim {
  acceptedPolicyVersion?: string;
  acceptedPolicyLanguage?: string;
  acceptedPolicyTextSha256?: string;
}

export interface PolicyMismatch {
  error: 'policy_version_mismatch';
  currentVersion: string;
  currentTextSha256: string;
  currentTexts: Readonly<Record<string, string>>;
}

export interface PolicyAssentIncomplete {
  error: 'policy_assent_incomplete';
  missing: string[];
  currentVersion: string;
  currentTexts: Readonly<Record<string, string>>;
}

export function policyAssentIncomplete(config: Config, claim: PolicyAssentClaim): PolicyAssentIncomplete | null {
  const missing: string[] = [];
  if (!claim.acceptedPolicyVersion) missing.push('acceptedPolicyVersion');
  if (!claim.acceptedPolicyLanguage) missing.push('acceptedPolicyLanguage');
  if (!claim.acceptedPolicyTextSha256) missing.push('acceptedPolicyTextSha256');
  if (missing.length === 0) return null;
  return {
    error: 'policy_assent_incomplete',
    missing,
    currentVersion: config.policyVersion,
    currentTexts: config.policyTexts,
  };
}

export function policyAssentLanguage(claim: PolicyAssentClaim): string {
  return claim.acceptedPolicyLanguage ?? POLICY_LANGUAGE_DEFAULT;
}

// A version not in force, a language not published or a different text digest (letter case aside) is
// refused, with the values in force.
export function policyAssentMismatch(config: Config, claim: PolicyAssentClaim): PolicyMismatch | null {
  const versionWrong = claim.acceptedPolicyVersion !== undefined && claim.acceptedPolicyVersion !== config.policyVersion;
  const expected = config.policyTexts[policyAssentLanguage(claim)];
  const languageWrong = expected === undefined;
  const textWrong =
    claim.acceptedPolicyTextSha256 !== undefined
    && expected !== undefined
    && claim.acceptedPolicyTextSha256.toLowerCase() !== expected.toLowerCase();
  if (!versionWrong && !languageWrong && !textWrong) return null;
  return {
    error: 'policy_version_mismatch',
    currentVersion: config.policyVersion,
    currentTextSha256: config.policyTexts[POLICY_LANGUAGE_DEFAULT] ?? '',
    currentTexts: config.policyTexts,
  };
}
