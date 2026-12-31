import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const newSessionToken = () => randomBytes(32).toString('base64url');

/** What the database stores. A plain SHA-256 is enough because the token is 256 random bits, not a password. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Tied to one session and useless without its cookie; the web app sends it back in a header on every write. */
export const csrfTokenFor = (sessionToken: string) => createHmac('sha256', sessionToken).update('swipesmart-csrf').digest('base64url');

/** Compares without revealing, through timing, how much of a guess was right. */
export function safeEqual(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}
