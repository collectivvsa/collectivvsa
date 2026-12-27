// The types of built-copy.mjs.
export declare const CONSOLE_SECTIONS: readonly string[];
export declare function sharedFile(language: string): string;
export declare function countryFile(language: string): string;
export declare function builtCopy(language: string): { app: Record<string, unknown>; console: Record<string, unknown> };
