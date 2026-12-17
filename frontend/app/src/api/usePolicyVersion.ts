// The policy check behind the create, join and re-acceptance forms: the version and SHA-256 of the
// documents this build shows, in the language shown, compared with the server's to tell when this
// build's text is out of date.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getPolicyVersion } from './initiatives';
import { useOptionalAuth } from '../auth/AuthContext';
import { POLICY_VERSION } from '../config/policy';
import { displayedPolicyLanguage, policyTextSha256 } from '../config/policyText';
import type { PolicyTextLanguage } from '../config/policyText';

export interface PolicyGate {
  displayedVersion: string;
  displayedLanguage: PolicyTextLanguage;
  displayedTextSha256: string | undefined;
  assentReady: boolean;
  currentVersion: string | undefined;
  currentTextSha256: string | undefined;
  isStale: boolean;
  effectiveDate: string | null | undefined;
  policyInEffect: boolean | undefined;
}

export function usePolicyGate(): PolicyGate {
  const { i18n } = useTranslation();
  const displayedLanguage = displayedPolicyLanguage(i18n.resolvedLanguage ?? i18n.language);
  const auth = useOptionalAuth();
  const fetcher = auth?.session ? auth.authFetch : undefined;
  const { data } = useQuery({
    queryKey: ['policy-version'],
    queryFn: () => getPolicyVersion(fetcher),
    staleTime: 5 * 60 * 1000,
  });
  const { data: displayedTextSha256 } = useQuery({
    queryKey: ['policy-text-sha256', displayedLanguage],
    queryFn: () => policyTextSha256(displayedLanguage),
    staleTime: Infinity,
  });
  const currentVersion = data?.version;
  const currentTextSha256 = data
    ? (data.texts?.[displayedLanguage] ?? (displayedLanguage === 'en' ? data.textSha256 : undefined))
    : undefined;
  const versionStale = currentVersion !== undefined && currentVersion !== POLICY_VERSION;
  const languageUnpublished =
    data != null
    && (data.texts ? data.texts[displayedLanguage] === undefined : displayedLanguage !== 'en');
  const textStale =
    currentTextSha256 !== undefined
    && displayedTextSha256 !== undefined
    && currentTextSha256.toLowerCase() !== displayedTextSha256.toLowerCase();
  return {
    displayedVersion: POLICY_VERSION,
    displayedLanguage,
    displayedTextSha256,
    assentReady: displayedTextSha256 !== undefined,
    currentVersion,
    currentTextSha256,
    isStale: versionStale || languageUnpublished || textStale,
    effectiveDate: data?.effectiveDate,
    policyInEffect: data?.inEffect ?? undefined,
  };
}
