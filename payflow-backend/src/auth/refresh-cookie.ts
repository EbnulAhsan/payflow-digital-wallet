import type { Request, Response } from 'express';

export const REFRESH_COOKIE_NAME = 'refresh_token';
const REFRESH_COOKIE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// The cookie is only sent to /api/v1/auth/* (login, refresh, logout).
export const REFRESH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict' as const,
  path: '/api/v1/auth',
};

/** Sets the rotating refresh token as a secure httpOnly cookie (NFR-SEC-05). */
export function setRefreshCookie(
  response: Response,
  token: string,
  expires: Date,
): void {
  response.cookie(REFRESH_COOKIE_NAME, token, {
    ...REFRESH_COOKIE_OPTIONS,
    maxAge: REFRESH_COOKIE_TTL_MS,
    expires,
  });
}

export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.cookie;
  if (!header) {
    return undefined;
  }

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) {
      continue;
    }

    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }

  return undefined;
}
