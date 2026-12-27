// The types of page-heads.mjs.
import type { PublicPage } from '../src/routes/publicPages.mjs';
export declare const SITE: string;
export declare const PREVIEW: { file: string; width: number; height: number };
export declare function english(key: string, values?: Record<string, string>): string;
export declare function headTags(page: PublicPage | null): string[];
export declare function withHead(html: string, page: PublicPage | null): string;
