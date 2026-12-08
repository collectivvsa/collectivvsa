// Accepts a push endpoint only as an https address on a fixed list of browser push services, so a member
// cannot point the server's push requests at any other address.
const ALLOWED_ENDPOINT_HOSTS: readonly string[] = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
];

const ALLOWED_ENDPOINT_HOST_SUFFIXES: readonly string[] = [
  '.push.apple.com',
  '.notify.windows.com',
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  return ALLOWED_ENDPOINT_HOSTS.includes(host) || ALLOWED_ENDPOINT_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}
