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
  let bodyBytes: Buffer | null = null;
  if (options.body !== undefined) {
    bodyBytes = typeof options.body === 'string' ? Buffer.from(options.body, 'utf8') : Buffer.from(options.body);
  }
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (bodyBytes !== null && !Object.keys(headers).some((name) => name.toLowerCase() === 'content-length')) {
    headers['Content-Length'] = String(bodyBytes.length);
  }
  return new Promise((resolve, reject) => {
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
          reject(new Error('response had no status'));
          return;
        }
        const headers = headersFrom(incoming);
        if (method === 'HEAD' || (status >= 300 && status < 400) || status === 204 || status === 304) {
          incoming.resume();
          resolve(new Response(null, { status, headers }));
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
            resolve(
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
          resolve(new Response(Buffer.concat(chunks), { status, headers }));
        });
        incoming.on('error', reject);
      },
    );
    const deadline = setTimeout(() => {
      req.destroy(new Error('timeout'));
    }, options.timeoutMs);
    const signal = options.signal;
    const onAbort = (): void => {
      const abortError = new Error('The operation was aborted.');
      abortError.name = 'AbortError';
      req.destroy(abortError);
    };
    if (signal !== undefined) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    req.on('close', () => {
      clearTimeout(deadline);
      signal?.removeEventListener('abort', onAbort);
    });
    req.on('error', reject);
    if (bodyBytes !== null) req.write(bodyBytes);
    req.end();
  });
}
