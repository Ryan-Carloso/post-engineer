import 'server-only';

import { TimeoutError } from './errors';
import { withTimeout } from './timeout';

const OUTBOUND_TIMEOUT_MS = 30_000;
export const OUTBOUND_UPLOAD_TIMEOUT_MS = 120_000;

function urlOf(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input);
}

function hostOf(input: RequestInfo | URL): string {
  try {
    return new URL(urlOf(input)).host;
  } catch {
    return 'unknown-host';
  }
}

export async function outboundFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs: number = OUTBOUND_TIMEOUT_MS,
): Promise<Response> {
  const abortController = new AbortController();
  try {
    return await withTimeout(
      fetch(input, { ...init, signal: abortController.signal }),
      { timeoutMs, abortController },
    );
  } catch (error) {
    if (error instanceof TimeoutError) {
      throw new TimeoutError(
        `Outbound request to ${hostOf(input)} timed out after ${timeoutMs}ms`,
        timeoutMs,
      );
    }
    throw error;
  }
}
