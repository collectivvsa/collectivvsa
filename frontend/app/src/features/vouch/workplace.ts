import type { InitiativeSummary } from '../../api/types';

export function workplaceText(initiative: Pick<InitiativeSummary, 'verificationMethod' | 'domain' | 'title'>): string {
  return initiative.verificationMethod === 'in_person' ? initiative.title : initiative.domain;
}
