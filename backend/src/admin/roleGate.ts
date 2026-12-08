// Approver accounts sign in through the operator console but may reach only signing in and out, the
// approval screen, and their own profile and avatar. Every other operator route refuses them.
// Operators are refused nothing here.

// The full list of routes an approver may reach. Anything not on it, including a request that matches
// no route, is refused.
const APPROVER_MAY_REACH: Readonly<Record<string, string>> = {
  'POST /admin/login': 'signing in',
  'POST /admin/refresh': 'keeping a session alive while reading a request',
  'POST /admin/logout': 'signing out',
  'GET /admin/approvals/me': 'whether this account is an active approver, so the page knows what to render',
  'POST /admin/approvals/lookup': 'reading what they are being asked to authorise',
  'POST /admin/approvals/approve': 'recording their own approval',
  'GET /admin/profile': 'reading their own name, contact details and avatar',
  'PATCH /admin/profile': 'setting their own name, contact details and avatar',
  'POST /admin/support-avatar/preview': 'seeing what an uploaded picture would look like as their tile',
  'POST /admin/support-avatar': 'storing their own avatar tile',
};

const APPROVER_ROLE = 'approver';

export function approverReachableRoutes(): string[] {
  return Object.keys(APPROVER_MAY_REACH);
}

export function approverReachReason(method: string, routePattern: string): string | undefined {
  return APPROVER_MAY_REACH[`${method.toUpperCase()} ${routePattern}`];
}

export function adminRoleRefused(role: string | undefined, method: string, routePattern: string | undefined): boolean {
  if (role !== APPROVER_ROLE) return false;
  if (routePattern === undefined) return true;
  return approverReachReason(method, routePattern) === undefined;
}
