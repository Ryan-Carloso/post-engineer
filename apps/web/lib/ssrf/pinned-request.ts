import http from 'node:http';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';

export const RESPONSE_OVERFLOW_HEADER = 'x-post-engineer-response-overflow';

export interface PinnedRequestOptions {
  method?: string;
  headers?: Readonly<Record<string, string>>;
  body?: Uint8Array | string;
  timeoutMs: number;
  maxBytes?: number;
  signal?: AbortSignal;
}

type PinnedLookup = NonNullable<http.RequestOptions['lookup']>;

function abortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason;
  return Object.assign(new Error('The operation was aborted'), { name: 'AbortError', code: 'ABORT_ERR' });
}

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
  let bodyBytes: Buffer | null = null;
  if (options.body !== undefined) {
    bodyBytes = typeof options.body === 'string' ? Buffer.from(options.body, 'utf8') : Buffer.from(options.body);
  }
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (bodyBytes !== null && !Object.keys(headers).some((name) => name.toLowerCase() === 'content-length')) {
    headers['Content-Length'] = String(bodyBytes.length);
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    let deadline: ReturnType<typeof setTimeout> | undefined = undefined;
    const cleanup = (): void => {
      if (deadline !== undefined) clearTimeout(deadline);
      signal?.removeEventListener('abort', onAbort);
    };
    const finishResolve = (value: Response): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const finishReject = (error: unknown): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onAbort = (): void => {
      if (signal === undefined) return;
      finishReject(abortError(signal));
      req.destroy();
    };
    const req = transport.request(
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
          finishReject(new Error('response had no status'));
          return;
        }
        const headers = headersFrom(incoming);
        if (method === 'HEAD' || (status >= 300 && status < 400) || status === 204 || status === 304) {
          incoming.resume();
          finishResolve(new Response(null, { status, headers }));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let overflowed = false;
        const maxBytes = options.maxBytes;
        incoming.on('data', (chunk: Buffer) => {
          if (overflowed) return;
          size += chunk.length;
          if (maxBytes !== undefined && size > maxBytes) {
            overflowed = true;
            finishResolve(
              new Response(null, {
                status: 413,
                headers: { [RESPONSE_OVERFLOW_HEADER]: '1' },
              }),
            );
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        incoming.on('end', () => {
          if (overflowed) return;
          finishResolve(new Response(Buffer.concat(chunks, size), { status, headers }));
        });
        incoming.on('error', finishReject);
      },
    );
    deadline = setTimeout(() => {
      req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    }, options.timeoutMs);
    req.on('close', () => {
      if (deadline !== undefined) clearTimeout(deadline);
      signal?.removeEventListener('abort', onAbort);
    });
    req.on('error', finishReject);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (bodyBytes !== null) req.write(bodyBytes);
    req.end();
  });
}
