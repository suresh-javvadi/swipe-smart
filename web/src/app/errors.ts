/** The API's own explanation of why it refused something, or a general one. */
export function errorMessage(err: unknown): string {
  const data = err && typeof err === 'object' && 'data' in err ? (err as { data?: unknown }).data : null;
  const message = data && typeof data === 'object' && 'message' in data ? (data as { message?: unknown }).message : null;
  if (typeof message === 'string') return message;
  return Array.isArray(message) ? message.join(', ') : 'Something went wrong. Please try again.';
}

/** The API's machine-readable reason for refusing something the user may still confirm. */
export function errorCode(err: unknown): string | null {
  const data = err && typeof err === 'object' && 'data' in err ? (err as { data?: unknown }).data : null;
  const code = data && typeof data === 'object' && 'code' in data ? (data as { code?: unknown }).code : null;
  return typeof code === 'string' ? code : null;
}
