// The exact form of a member's public handle: eight characters from a fixed alphabet. The app checks a
// handle the server sends against it before taking the value as a member's handle.
export const HANDLE_SHAPE = /^[2-9a-hjkmnp-z]{8}$/;

export function isHandle(value: unknown): value is string {
  return typeof value === 'string' && HANDLE_SHAPE.test(value);
}
