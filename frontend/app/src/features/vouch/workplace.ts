// The workplace name printed on badges and the flyer: the group's work domain, or the group's title in a
// group without work-account verification, which has no domain.
import type { InitiativeSummary } from '../../api/types';

export function workplaceText(initiative: Pick<InitiativeSummary, 'verificationMethod' | 'domain' | 'title'>): string {
  return initiative.verificationMethod === 'in_person' ? initiative.title : initiative.domain;
}
