export const HANDLE_SHAPE = /^[2-9a-hjkmnp-z]{8}$/;

export function isHandle(value: unknown): value is string {
  return typeof value === 'string' && HANDLE_SHAPE.test(value);
}
