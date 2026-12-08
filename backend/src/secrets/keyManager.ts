// The key operations each server process may use. Every group has two keys of its own: a content key for
// what the group stores, and a contact key for members' notification contacts (email and push).

// References to a group's two keys. In production the keys themselves are held outside the database.
export interface InitiativeDekRefs {
  contentDekRef: string;
  contactDekRef: string;
}

// What the web server may do with a group's keys: create them, encrypt and decrypt with them, and derive
// from them the keys for the identity fingerprint and the username index.
export interface ApiKeyManager {
  deriveDekSubkey(dekRef: string, info: string): Promise<Buffer>;

  deriveIdentityKey(dekRef: string, initiativeId: string): Promise<Buffer>;

  generateInitiativeDeks(): Promise<InitiativeDekRefs>;

  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;

  encryptBytes(dekRef: string, plaintext: Buffer): Promise<Buffer>;

  decryptBytes(dekRef: string, wrapped: Buffer): Promise<Buffer>;
}

// What the notification sender may do: decrypt a member's notification contact when sending.
export interface NotificationWorkerKeyManager {
  unwrapDek(dekRef: string, wrapped: Buffer): Promise<string>;
}

// What the closing process may do: destroy a group's keys when the group closes.
export interface CloseWorkerKeyManager {
  destroyDek(dekRef: string): Promise<void>;
}
