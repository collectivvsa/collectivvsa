// Responses that carry a credential, such as sign-in tokens, check-in and invite codes, recovery codes
// and organizer keys, are never compressed, nor is anything under /auth/ or a request no route matched. A
// secret compressed beside text an attacker controls could leak through the response size.

const CREDENTIAL_ROUTES: ReadonlySet<string> = new Set([
  'POST /admin/login',
  'POST /admin/refresh',
  'POST /participants',
  'POST /initiatives/draft',
  'GET /initiatives/:id/checkin/code',
  'POST /initiatives/:id/checkin/start',
  'POST /initiatives/:id/checkin/rotate',
  'GET /initiatives/:id/verified/strike/checkin/code',
  'POST /initiatives/:id/verified/strike/checkin/start',
  'POST /initiatives/:id/verified/strike/checkin/rotate',
  'GET /initiatives/:id/join-qr',
  'POST /initiatives/:id/invite-code/change',
  'POST /initiatives/:id/join-preview',
  'POST /initiatives/:id/recovery-code',
  'POST /initiatives/:id/organizer-recovery-code',
  'POST /initiatives/:id/organizer-reissue/claim',
  'POST /initiatives/:id/organizer-reissue/reclaim',
  'POST /initiatives/:id/organizer-handover/accept',
  'PATCH /initiatives/:id/organizer-notify-preference',
  'POST /initiatives/in-person',
  'POST /initiatives/:id/code-join',
  'POST /initiatives/:id/vouch/code',
  'POST /vouch/sign',
]);

export function neverCompressed(method: string, routePattern: string | undefined): boolean {
  if (!routePattern) return true;
  if (routePattern.startsWith('/auth/')) return true;
  return CREDENTIAL_ROUTES.has(`${method.toUpperCase()} ${routePattern}`);
}
