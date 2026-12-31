import type { Request, Response } from 'express';
import { SESSION_MAX_AGE_MS } from './auth.service';

// Secure unless switched off for plain-HTTP development on a phone or in
// Safari. The __Host- prefix makes the browser itself insist on Secure, no
// Domain and Path=/, so a sibling subdomain can't plant a cookie here.
const isSecure = () => process.env.COOKIE_SECURE !== 'false';
const cookieName = () => (isSecure() ? '__Host-swipesmart_session' : 'swipesmart_session');
const attributes = () => ({ httpOnly: true, sameSite: 'lax' as const, secure: isSecure(), path: '/' });

export function readSessionToken(req: Request): string | null {
  const prefix = `${cookieName()}=`;
  const pair = (req.headers.cookie ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return pair?.slice(prefix.length) || null;
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(cookieName(), token, { ...attributes(), maxAge: SESSION_MAX_AGE_MS });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(cookieName(), attributes());
}
