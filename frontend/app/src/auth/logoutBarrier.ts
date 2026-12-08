// Remembers in local storage a sign-out the server has not confirmed, per role (member, organizer,
// operator). It holds only the role names, never a group, a token or a name.
const KEY = 'cva-logout-pending';

export type LogoutScope = 'organizer' | 'participant' | 'admin';

function read(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function write(scopes: string[]): void {
  try {
    if (scopes.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(scopes));
  } catch {
  }
}

// Set before a sign-out's revoke is sent, and removed once the server confirms it or the role signs in
// again.
export function markLogoutPending(scope: LogoutScope): void {
  const scopes = read();
  if (!scopes.includes(scope)) write([...scopes, scope]);
}

export function clearLogoutPending(scope: LogoutScope): void {
  const scopes = read();
  if (scopes.includes(scope)) write(scopes.filter((s) => s !== scope));
}

export function isLogoutPending(scope: LogoutScope): boolean {
  return read().includes(scope);
}
