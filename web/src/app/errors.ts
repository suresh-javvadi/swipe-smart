/** The API's machine-readable reason for refusing something the user may still confirm. */
export function errorCode(err: unknown): string | null {
  const data = err && typeof err === 'object' && 'data' in err ? (err as { data?: unknown }).data : null;
  const code = data && typeof data === 'object' && 'code' in data ? (data as { code?: unknown }).code : null;
  return typeof code === 'string' ? code : null;
}
