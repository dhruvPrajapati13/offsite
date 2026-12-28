import type { CookieOptions, Response } from 'express';
import { config } from '../config.js';
import type { Session } from './auth.service.js';

export const REFRESH_COOKIE = 'offsite_rt';

/** For every cookie of ours: out of reach of scripts, and not sent along by other sites' forms. */
export const cookieOptions: CookieOptions = { httpOnly: true, sameSite: 'lax', secure: config.isProd, path: '/' };

/** Keeps the refresh token in its cookie and gives the rest of the session as the answer. */
export function startSession(res: Response, session: Session) {
  res.cookie(REFRESH_COOKIE, session.refreshToken, { ...cookieOptions, expires: session.refreshExpiresAt });
  return { accessToken: session.accessToken, ...session.me };
}
