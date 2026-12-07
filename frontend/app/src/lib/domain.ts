export const DOMAIN_PATTERN =
  /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)+$/;

export function normalizeDomain(input: string): string {
  const at = input.lastIndexOf('@');
  const afterAddress = at === -1 ? input : input.slice(at + 1);
  return afterAddress.trim().toLowerCase().replace(/\.+$/, '');
}

export function isDomain(value: string): boolean {
  return value.length <= 253 && DOMAIN_PATTERN.test(value);
}
