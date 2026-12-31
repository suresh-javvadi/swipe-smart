/** Web addresses the app may be opened from, as listed in CORS_ORIGIN. */
export function allowedOrigins(): string[] {
  return (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(',').map((origin) => origin.trim()).filter(Boolean);
}

// The private address ranges home routers hand out, on the web app's dev ports only.
const HOME_NETWORK_ORIGIN = /^http:\/\/(10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}):(5173|5174)$/;

/**
 * ALLOW_LOCAL_NETWORK=true also accepts any home-network address, so a phone keeps
 * working when this computer's address changes. Development only: never in production.
 */
export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  if (allowedOrigins().includes(origin)) return true;
  return process.env.ALLOW_LOCAL_NETWORK === 'true' && process.env.NODE_ENV !== 'production' && HOME_NETWORK_ORIGIN.test(origin);
}
