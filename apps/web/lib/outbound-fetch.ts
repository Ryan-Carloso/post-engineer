import 'server-only';

import { TimeoutError } from './errors';
import { withTimeout } from './timeout';

const OUTBOUND_TIMEOUT_MS = 30_000;
export const OUTBOUND_UPLOAD_TIMEOUT_MS = 120_000;

function hostOf(url: string | URL): string {
  try {
    return new URL(String(url)).host;
  } catch {
    return 'unknown-host';
  }
}

export async function outboundFetch(
  url: string | URL,
  init: RequestInit = {},
  timeoutMs: number = OUTBOUND_TIMEOUT_MS,
): Promise<Response> {
  const abortController = new AbortController();
  try {
    return await withTimeout(
      fetch(url, { ...init, signal: abortController.signal }),
      { timeoutMs, abortController },
    );
  } catch (error) {
    if (error instanceof TimeoutError) {
      throw new TimeoutError(
        `Outbound request to ${hostOf(url)} timed out after ${timeoutMs}ms`,
        timeoutMs,
      );
    }
    throw error;
  }
}
