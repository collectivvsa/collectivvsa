// Which console routes each account may reach. An approver: the approval screen and their profile. A labor organizer: their
// profile, notifications, conversations with members and two chats. An operator: all but what is the labor organizers' own.
// Each signs in and out, and reaches only the screen for their own password and authenticator until they have set them.

// The full list of routes an approver may reach. Anything not on it, including a request that matches
// no route, is refused.
const APPROVER_MAY_REACH: Readonly<Record<string, string>> = {
  'POST /admin/login': 'signing in',
  'POST /admin/refresh': 'keeping a session alive while reading a request',
  'POST /admin/logout': 'signing out',
  'GET /admin/me': 'which kind of account this is, so the page knows what to render',
  'POST /admin/credentials/authenticator': 'scanning an authenticator secret of their own',
  'POST /admin/credentials': 'choosing their own password and authenticator secret',
  'GET /admin/approvals/me': 'whether this account is an active approver, so the page knows what to render',
  'POST /admin/approvals/lookup': 'reading what they are being asked to authorise',
  'POST /admin/approvals/approve': 'recording their own approval',
  'GET /admin/profile': 'reading their own name, contact details and avatar',
  'PATCH /admin/profile': 'setting their own name, contact details and avatar',
  'POST /admin/support-avatar/preview': 'seeing what an uploaded picture would look like as their tile',
  'POST /admin/support-avatar': 'storing their own avatar tile',
};

// The routes a labor organizer may reach, beside the two groups of routes made for them.
const PROFESSIONAL_MAY_REACH: Readonly<Record<string, string>> = {
  'POST /admin/login': 'signing in',
  'POST /admin/refresh': 'keeping a session alive',
  'POST /admin/logout': 'signing out',
  'GET /admin/me': 'which kind of account this is, so the page knows what to render',
  'POST /admin/credentials/authenticator': 'scanning an authenticator secret of their own',
  'POST /admin/credentials': 'choosing their own password and authenticator secret',
  'GET /admin/profile': 'reading their own name, contact details and avatar',
  'PATCH /admin/profile': 'setting their own name, contact details and avatar',
  'POST /admin/support-avatar/preview': 'seeing what an uploaded picture would look like as their tile',
  'POST /admin/support-avatar': 'storing their own avatar tile',
  'GET /admin/notification-settings': 'reading where their own notification emails go',
  'PUT /admin/notification-settings': 'choosing their own notification emails',
};

// What an account still on its temporary password and authenticator secret may reach: which screen to show, and
// replacing them. Signing in, refreshing and signing out need no signed-in account.
const OPEN_ON_TEMPORARY_CREDENTIALS: ReadonlySet<string> = new Set([
  'GET /admin/me',
  'POST /admin/credentials/authenticator',
  'POST /admin/credentials',
]);

export function temporaryCredentialRoutes(): string[] {
  return [...OPEN_ON_TEMPORARY_CREDENTIALS];
}

export function openOnTemporaryCredentials(method: string, routePattern: string | undefined): boolean {
  return routePattern !== undefined && OPEN_ON_TEMPORARY_CREDENTIALS.has(`${method.toUpperCase()} ${routePattern}`);
}

// The labor organizers' own area is closed to operators too: members' conversations with them, and
// the chat among themselves.
const PROFESSIONAL_AREA = '/admin/professional/';
const SHARED_AREA = '/admin/shared-chat';

const inArea = (routePattern: string, area: string): boolean =>
  area.endsWith('/') ? routePattern.startsWith(area) : routePattern === area || routePattern.startsWith(`${area}/`);

const APPROVER_ROLE = 'approver';
const OPERATOR_ROLE = 'operator';
const PROFESSIONAL_ROLE = 'professional';

export function professionalListedRoutes(): string[] {
  return Object.keys(PROFESSIONAL_MAY_REACH);
}

export function professionalReachReason(method: string, routePattern: string): string | undefined {
  if (inArea(routePattern, PROFESSIONAL_AREA)) return 'their own area: members\' conversations with them, and their chat';
  if (inArea(routePattern, SHARED_AREA)) return 'the chat they share with the operators';
  return PROFESSIONAL_MAY_REACH[`${method.toUpperCase()} ${routePattern}`];
}

export function approverReachableRoutes(): string[] {
  return Object.keys(APPROVER_MAY_REACH);
}

export function approverReachReason(method: string, routePattern: string): string | undefined {
  return APPROVER_MAY_REACH[`${method.toUpperCase()} ${routePattern}`];
}

export function adminRoleRefused(role: string | undefined, method: string, routePattern: string | undefined): boolean {
  if (role === OPERATOR_ROLE) return routePattern !== undefined && inArea(routePattern, PROFESSIONAL_AREA);
  if (routePattern === undefined) return true;
  if (role === APPROVER_ROLE) return approverReachReason(method, routePattern) === undefined;
  if (role === PROFESSIONAL_ROLE) return professionalReachReason(method, routePattern) === undefined;
  return true;
}
