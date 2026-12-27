// The types of publicPages.mjs.
export interface PublicPage {
  path: string;
  file: string;
  name?: string;
  document?: string;
  fixed?: string;
  about: string;
  sentences?: number;
}
export type ReadCopy = (key: string, values?: Record<string, string>) => string;
export declare const PUBLIC_PAGES: readonly PublicPage[];
export declare const PLAIN_NAME: string;
export declare function nameOf(page: PublicPage, t: ReadCopy): string;
export declare function aboutOf(page: PublicPage, t: ReadCopy): string;
export declare function publicPageAt(pathname: string): PublicPage | undefined;
