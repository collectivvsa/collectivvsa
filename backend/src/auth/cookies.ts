// The refresh-token cookies, one each for members, organizers and operators. Each is httpOnly,
// SameSite=Strict, Secure unless the server runs on a plain-http local machine, limited to its own sign-in
// path, and set without an expiry date (a session cookie).
import type { FastifyReply } from 'fastify';
import type { Config } from '../config.js';

export const ORGANIZER_REFRESH_COOKIE = 'cva_organizer_refresh';
const ORGANIZER_AUTH_PATH = '/auth/organizer';

export const PARTICIPANT_REFRESH_COOKIE = 'cva_participant_refresh';
const PARTICIPANT_AUTH_PATH = '/auth/participant';

export const ADMIN_REFRESH_COOKIE = 'cva_admin_refresh';
const ADMIN_AUTH_PATH = '/admin';

function onLocalMachine(config: Config): boolean {
  return config.isDevelopment && config.frontendOrigins.every((o) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o));
}

function setRefreshCookie(
  reply: FastifyReply,
  config: Config,
  name: string,
  path: string,
  refreshToken: string,
  _expiresAt: Date,
): void {
  reply.setCookie(name, refreshToken, {
    httpOnly: true,
    secure: !onLocalMachine(config),
    sameSite: 'strict',
    path,
  });
}

function clearRefreshCookie(reply: FastifyReply, config: Config, name: string, path: string): void {
  reply.clearCookie(name, {
    path,
    secure: !onLocalMachine(config),
    sameSite: 'strict',
    httpOnly: true,
  });
}

export function setOrganizerRefreshCookie(
  reply: FastifyReply,
  config: Config,
  refreshToken: string,
  expiresAt: Date,
): void {
  setRefreshCookie(reply, config, ORGANIZER_REFRESH_COOKIE, ORGANIZER_AUTH_PATH, refreshToken, expiresAt);
}

export function clearOrganizerRefreshCookie(reply: FastifyReply, config: Config): void {
  clearRefreshCookie(reply, config, ORGANIZER_REFRESH_COOKIE, ORGANIZER_AUTH_PATH);
}

export function setParticipantRefreshCookie(
  reply: FastifyReply,
  config: Config,
  refreshToken: string,
  expiresAt: Date,
): void {
  setRefreshCookie(reply, config, PARTICIPANT_REFRESH_COOKIE, PARTICIPANT_AUTH_PATH, refreshToken, expiresAt);
}

export function clearParticipantRefreshCookie(reply: FastifyReply, config: Config): void {
  clearRefreshCookie(reply, config, PARTICIPANT_REFRESH_COOKIE, PARTICIPANT_AUTH_PATH);
}

export function setAdminRefreshCookie(reply: FastifyReply, config: Config, refreshToken: string, expiresAt: Date): void {
  setRefreshCookie(reply, config, ADMIN_REFRESH_COOKIE, ADMIN_AUTH_PATH, refreshToken, expiresAt);
}

export function clearAdminRefreshCookie(reply: FastifyReply, config: Config): void {
  clearRefreshCookie(reply, config, ADMIN_REFRESH_COOKIE, ADMIN_AUTH_PATH);
}
