export interface InitiativeDekRefs {
  contentDekRef: string;
  contactDekRef: string;
}

export interface ApiKeyManager {
  deriveDekSubkey(dekRef: string, info: string): Promise<Buffer>;

  deriveIdentityKey(dekRef: string, initiativeId: string): Promise<Buffer>;

  generateInitiativeDeks(): Promise<InitiativeDekRefs>;

  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;

  encryptBytes(dekRef: string, plaintext: Buffer): Promise<Buffer>;

  decryptBytes(dekRef: string, wrapped: Buffer): Promise<Buffer>;
}

export interface NotificationWorkerKeyManager {
  unwrapDek(dekRef: string, wrapped: Buffer): Promise<string>;
}

export interface CloseWorkerKeyManager {
  destroyDek(dekRef: string): Promise<void>;
}
