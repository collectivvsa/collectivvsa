// What a country supplies: its wording, date and number conventions, currency, the union gauge's
// thresholds, a few starting points for reaching a union, and the organizer guide's reading list.
import type { Language } from '../i18n/language';
import type { NoteMarkName } from '../components/noteMarks';
import type { Industry } from '../features/union/industries';

export interface CountryDefinition {
  readonly id: string;
  readonly copy: Readonly<Record<Language, Readonly<Record<string, unknown>>>>;
  readonly dateTags: Readonly<Record<Language, readonly string[]>>;
  readonly currency: string;
  readonly union: CountryUnion;
  readonly guide: CountryGuide;
}

export interface CountryLink {
  readonly url: string;
  readonly byLanguage?: Readonly<Partial<Record<Language, string>>>;
}

export interface UnionLink {
  readonly name: string;
  readonly url: string;
}

export interface CountryUnion {
  readonly floor: number;
  readonly benchmark: number;
  readonly locator: UnionLink;
  readonly byIndustry: Readonly<Partial<Record<Industry, readonly UnionLink[]>>>;
  readonly learn: readonly { readonly key: string; readonly url: string }[];
}

export interface CountryGuide {
  readonly learnLinks: readonly (CountryLink & { readonly key: string; readonly mark: NoteMarkName })[];
  readonly learnBooks: readonly (CountryLink & { readonly key: string })[];
}

export function linkFor(link: CountryLink, language: string): string {
  const base = language.split('-')[0] as Language;
  return link.byLanguage?.[base] ?? link.url;
}
