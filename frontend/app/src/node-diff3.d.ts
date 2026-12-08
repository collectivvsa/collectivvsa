// Type declarations for the node-diff3 library's three-way merge, which merges a suggested edit into the
// current text of a group document.
declare module 'node-diff3' {
  interface Diff3ConflictRegion {
    a: string[];
    aIndex: number;
    o: string[];
    oIndex: number;
    b: string[];
    bIndex: number;
  }
  export function diff3Merge(
    a: string[] | string,
    o: string[] | string,
    b: string[] | string,
  ): Array<{ ok: string[] } | { conflict: Diff3ConflictRegion }>;
}
