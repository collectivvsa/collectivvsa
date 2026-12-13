// The shape of wording the server chooses for the Data tab: a key, optionally with values to fill in.

export type CopyRef = string | { key: string; params: Record<string, string | number> };
export type Copy = CopyRef | CopyRef[];
