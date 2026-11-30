const POOL_TIMEOUT_MESSAGE = 'Timed out acquiring connection from connection pool';

export function isPoolTimeoutError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current !== null && current !== undefined && !seen.has(current)) {
    seen.add(current);
    if (typeof current === 'string') return current.includes(POOL_TIMEOUT_MESSAGE);
    if (typeof current !== 'object') return false;
    const message = (current as { message?: unknown }).message;
    if (typeof message === 'string' && message.includes(POOL_TIMEOUT_MESSAGE)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
