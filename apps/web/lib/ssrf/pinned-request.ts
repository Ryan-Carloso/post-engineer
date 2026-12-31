import http from 'node:http';
import type { ClientRequest, IncomingMessage } from 'node:http';
import https from 'node:https';
import { pipeline } from 'node:stream';

export const RESPONSE_OVERFLOW_HEADER = 'x-post-engineer-response-overflow';

export interface PinnedRequestOptions {
  method?: string;
  headers?: Readonly<Record<string, string>>;
  body?: string | Uint8Array | Blob;
  timeoutMs: number;
  maxBytes?: number;
  signal?: AbortSignal;
}

export class PinnedResponseTooLargeError extends Error {
  constructor(public maxBytes: number) {
    super(`response exceeded ${maxBytes} bytes`);
    this.name = 'PinnedResponseTooLargeError';
  }
}

type PinnedLookup = NonNullable<http.RequestOptions['lookup']>;

function pinnedLookup(addresses: readonly string[]): PinnedLookup {
  return (_hostname, options, callback) => {
    const pinned = addresses.map((address) => ({
      address,
      family: address.includes(':') ? 6 : 4,
    }));
    if (pinned.length === 0) {
      callback(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }), '', 0);
      return;
    }
    if (options.all === true) {
      callback(null, pinned);
      return;
    }
    callback(null, pinned[0].address, pinned[0].family);
  };
}

function headersFrom(incoming: IncomingMessage): Headers {
  const headers = new Headers();
  const contentType = incoming.headers['content-type'];
  if (typeof contentType === 'string') headers.set('content-type', contentType);
  const contentLength = incoming.headers['content-length'];
  if (typeof contentLength === 'string' && contentLength.length > 0) {
    headers.set('content-length', contentLength);
  }
  const location = incoming.headers.location;
  if (typeof location === 'string' && location.length > 0) {
    headers.set('location', location);
  }
  const link = incoming.headers.link;
  if (typeof link === 'string' && link.length > 0) {
    headers.set('link', link);
  }
  const retryAfter = incoming.headers['retry-after'];
  if (typeof retryAfter === 'string' && retryAfter.length > 0) {
    headers.set('retry-after', retryAfter);
  }
  const wwwAuthenticate = incoming.headers['www-authenticate'];
  if (typeof wwwAuthenticate === 'string' && wwwAuthenticate.length > 0) {
    headers.set('www-authenticate', wwwAuthenticate);
  }
  return headers;
}

function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) return reason;
  const error = new Error('The request was aborted.');
  error.name = 'AbortError';
  return error;
}

const BODILESS_STATUSES: ReadonlySet<number> = new Set([204, 205, 304]);

function hasNoBody(method: string, status: number): boolean {
  return method === 'HEAD' || (status >= 300 && status < 400) || BODILESS_STATUSES.has(status);
}

const BODY_CHUNK_BYTES = 256 * 1024;

async function* chunksOf(body: Blob): AsyncGenerator<Uint8Array> {
  for (let offset = 0; offset < body.size; offset += BODY_CHUNK_BYTES) {
    yield new Uint8Array(await body.slice(offset, offset + BODY_CHUNK_BYTES).arrayBuffer());
  }
}

export function requestPinned(
  url: string,
  addresses: readonly string[],
  options: PinnedRequestOptions,
): Promise<Response> {
  const parsed = new URL(url);
  const transport = parsed.protocol === 'https:' ? https : http;
  const method = options.method ?? 'GET';
  const signal = options.signal;
  if (signal?.aborted === true) {
    return Promise.reject(abortError(signal));
  }
  const bodyBlob = options.body instanceof Blob ? options.body : null;
  let bodyBytes: Buffer | null = null;
  if (options.body !== undefined && !(options.body instanceof Blob)) {
    bodyBytes = typeof options.body === 'string' ? Buffer.from(options.body, 'utf8') : Buffer.from(options.body);
  }
  const bodyLength = bodyBlob?.size ?? bodyBytes?.length;
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (bodyLength !== undefined && !Object.keys(headers).some((name) => name.toLowerCase() === 'content-length')) {
    headers['Content-Length'] = String(bodyLength);
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const state: { req?: ClientRequest; deadline?: ReturnType<typeof setTimeout> } = {};
    const cleanup = (): void => {
      if (state.deadline !== undefined) clearTimeout(state.deadline);
      signal?.removeEventListener('abort', onAbort);
    };
    const settle = (callback: () => void): void => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const onAbort = (): void => {
      if (signal === undefined) return;
      const error = abortError(signal);
      settle(() => {
        state.req?.destroy();
        reject(error);
      });
    };
    state.req = transport.request(
      parsed,
      {
        method,
        headers,
        lookup: pinnedLookup(addresses),
      },
      (incoming) => {
        const status = incoming.statusCode;
        if (typeof status !== 'number') {
          incoming.resume();
          settle(() => reject(new Error('response had no status')));
          return;
        }
        if (status < 200 || status > 599) {
          settle(() => reject(new Error(`response had an unsupported status ${status}`)));
          state.req?.destroy();
          return;
        }
        const headerValues = headersFrom(incoming);
        if (hasNoBody(method, status)) {
          settle(() => resolve(new Response(null, { status, headers: headerValues })));
          state.req?.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const maxBytes = options.maxBytes;
        incoming.on('data', (chunk: Buffer) => {
          if (settled) return;
          size += chunk.length;
          if (maxBytes !== undefined && size > maxBytes) {
            settle(() => {
              state.req?.destroy();
              reject(new PinnedResponseTooLargeError(maxBytes));
            });
            return;
          }
          chunks.push(chunk);
        });
        incoming.on('end', () => {
          settle(() => resolve(new Response(Buffer.concat(chunks, size), { status, headers: headerValues })));
        });
        incoming.on('error', (error) => {
          settle(() => reject(error));
        });
      },
    );
    state.deadline = setTimeout(() => {
      settle(() => {
        state.req?.destroy();
        reject(new Error('timeout'));
      });
    }, options.timeoutMs);
    state.req.on('close', () => {
      if (state.deadline !== undefined) clearTimeout(state.deadline);
    });
    state.req.on('error', (error) => {
      settle(() => reject(error));
    });
    if (signal !== undefined) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    if (bodyBlob !== null) {
      const blob = bodyBlob;
      let bodyReadError: Error | null = null;
      async function* trackedChunks(): AsyncGenerator<Uint8Array> {
        try {
          yield* chunksOf(blob);
        } catch (error) {
          bodyReadError = error instanceof Error ? error : new Error(String(error));
          throw error;
        }
      }
      pipeline(trackedChunks(), state.req, () => {
        if (bodyReadError === null) return;
        const error = bodyReadError;
        settle(() => {
          state.req?.destroy();
          reject(error);
        });
      });
      return;
    }
    if (bodyBytes !== null) state.req.write(bodyBytes);
    state.req.end();
  });
}
