import 'server-only';

import { TimeoutError } from './errors';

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

function timedOut(input: RequestInfo | URL, timeoutMs: number): TimeoutError {
  return new TimeoutError(
    `Outbound request to ${hostOf(input)} timed out after ${timeoutMs}ms`,
    timeoutMs,
  );
}

function boundBody(
  source: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  didTimeOut: () => boolean,
  clearDeadline: () => void,
  input: RequestInfo | URL,
  timeoutMs: number,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  let finished = false;
  let output: ReadableStreamDefaultController<Uint8Array> | null = null;

  const finish = (error?: unknown): void => {
    if (finished || output === null) return;
    finished = true;
    clearDeadline();
    if (error === undefined) output.close();
    else output.error(error);
  };

  signal.addEventListener(
    'abort',
    () => {
      void reader.cancel().catch(() => undefined);
      finish(didTimeOut() ? timedOut(input, timeoutMs) : new DOMException('The operation was aborted.', 'AbortError'));
    },
    { once: true },
  );

  return new ReadableStream<Uint8Array>({
    start(controller) {
      output = controller;
    },
    async pull(controller) {
      if (finished) return;
      try {
        const { done, value } = await reader.read();
        if (done) {
          finished = true;
          clearDeadline();
          controller.close();
          return;
        }
        if (!finished) controller.enqueue(value);
      } catch (error) {
        if (!finished) {
          finished = true;
          clearDeadline();
          controller.error(error);
        }
      }
    },
    async cancel(reason) {
      finished = true;
      clearDeadline();
      await reader.cancel(reason);
    },
  });
}

export async function outboundFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs: number = OUTBOUND_TIMEOUT_MS,
): Promise<Response> {
  const abortController = new AbortController();
  const requestSignal = input instanceof Request ? input.signal : undefined;
  const callerSignals = [init.signal, requestSignal].filter(
    (candidate): candidate is AbortSignal => candidate !== undefined && candidate !== null,
  );
  const signal = callerSignals.length > 0
    ? AbortSignal.any([...callerSignals, abortController.signal])
    : abortController.signal;

  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      expired = true;
      abortController.abort();
      reject(timedOut(input, timeoutMs));
    }, timeoutMs);
  });
  const clearDeadline = (): void => {
    if (timer !== undefined) clearTimeout(timer);
  };

  let response: Response;
  try {
    response = await Promise.race([fetch(input, { ...init, signal }), deadline]);
  } catch (error) {
    clearDeadline();
    throw error;
  }

  if (response.body === null) {
    clearDeadline();
    return response;
  }

  const body = boundBody(response.body, signal, () => expired, clearDeadline, input, timeoutMs);
  return new Response(body, response);
}
