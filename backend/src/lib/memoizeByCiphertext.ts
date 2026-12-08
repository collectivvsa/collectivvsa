// Decrypts each distinct stored ciphertext once while a page is built. It is keyed on the ciphertext
// bytes, which differ for every stored value, so one row's text is never served for another's.
export function memoizeByCiphertext<T>(decrypt: (enc: Buffer) => Promise<T>): (enc: Buffer) => Promise<T> {
  const cache = new Map<string, Promise<T>>();
  return (enc) => {
    const key = enc.toString('base64');
    let hit = cache.get(key);
    if (!hit) {
      hit = decrypt(enc);
      cache.set(key, hit);
    }
    return hit;
  };
}
