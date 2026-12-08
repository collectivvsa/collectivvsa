// A new password's minimum length, 8 characters, checked in the browser wherever recovery or a seat move
// sets a new password. The server never receives the password, so it cannot check it.
import { ApiError } from '../api/client';

export const PASSWORD_MIN = 8;
export const PASSWORD_TOO_SHORT = 'password_too_short';

export function requireNewPassword(password: string): void {
  if (password.length < PASSWORD_MIN) throw new ApiError(400, PASSWORD_TOO_SHORT);
}
