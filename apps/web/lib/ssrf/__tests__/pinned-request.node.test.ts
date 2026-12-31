import { EventEmitter } from 'node:events';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PinnedResponseTooLargeError, requestPinned } from '../pinned-request';

type PinnedLookup = (
  hostname: string,
  options: { all?: boolean },
  callback: (error: NodeJS.ErrnoException | null, address: unknown, family?: number) => void,
) => void;

function stubTlsConnect(
  onConnect: (options: tls.ConnectionOptions, socket: net.Socket) => void,
): void {
  vi.spyOn(tls, 'connect').mockImplementation(((options: tls.ConnectionOptions) => {
    const socket = new net.Socket();
    queueMicrotask(() => onConnect(options, socket));
    return socket;
  }) as typeof tls.connect);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('requestPinned dials the validated address', () => {
  it('asks the socket lookup for the pinned addresses and keeps the URL host', async () => {
    const answers: unknown[] = [];
    const singles: Array<{ address: unknown; family: unknown }> = [];
    const targets: Array<{ host?: string; port?: number; servername?: string }> = [];
    stubTlsConnect((options, socket) => {
      targets.push({ host: options.host, port: options.port, servername: options.servername });
      const lookup = options.lookup as PinnedLookup | undefined;
      lookup?.(options.host ?? '', { all: true }, (_error, address) => {
        answers.push(address);
      });
      lookup?.(options.host ?? '', {}, (_error, address, family) => {
        singles.push({ address, family });
      });
      socket.destroy(new Error('stopped'));
    });

    await expect(
      requestPinned('https://pinned.invalid/a.png', ['93.184.215.14', '2606:4700:4700::1111'], {
        timeoutMs: 1000,
      }),
    ).rejects.toThrow('stopped');
    await expect(
      requestPinned('https://pinned.invalid/a.png', ['2606:4700:4700::1111'], { timeoutMs: 1000 }),
    ).rejects.toThrow('stopped');

    expect(targets).toEqual([
      { host: 'pinned.invalid', port: 443, servername: 'pinned.invalid' },
      { host: 'pinned.invalid', port: 443, servername: 'pinned.invalid' },
    ]);
    expect(answers[0]).toEqual([
      { address: '93.184.215.14', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ]);
    expect(singles[0]).toEqual({ address: '93.184.215.14', family: 4 });
    expect(singles[1]).toEqual({ address: '2606:4700:4700::1111', family: 6 });
  });

  it('fails closed when the pinned address list is empty', async () => {
    let code: string | undefined;
    stubTlsConnect((options, socket) => {
      const lookup = options.lookup as PinnedLookup | undefined;
      lookup?.(options.host ?? '', { all: true }, (error) => {
        code = error?.code;
        socket.destroy(error ?? new Error('missing lookup error'));
      });
    });

    await expect(requestPinned('https://pinned.invalid/a.png', [], { timeoutMs: 1000 })).rejects.toThrow(
      /ENOTFOUND/,
    );
    expect(code).toBe('ENOTFOUND');
  });

  it('aborts when the pinned socket does not connect before the timeout', async () => {
    const connect = tls.connect;
    vi.spyOn(tls, 'connect').mockImplementation(((options: tls.ConnectionOptions) => {
      const hung: tls.ConnectionOptions = { ...options, lookup: () => undefined };
      return connect(hung);
    }) as typeof tls.connect);

    await expect(
      requestPinned('https://pinned.invalid/a.png', ['93.184.215.14'], { timeoutMs: 30 }),
    ).rejects.toThrow('timeout');
  });
});

describe('requestPinned response edges', () => {
  it('forwards response headers including Retry-After', async () => {
    vi.spyOn(https, 'request').mockImplementation(((_url, _options, callback) => {
      const req = new EventEmitter() as EventEmitter & { end: () => void; destroy: (error?: Error) => void };
      req.destroy = (error?: Error) => {
        req.emit('error', error ?? new Error('destroyed'));
        req.emit('close');
      };
      req.end = () => {
        const incoming = new EventEmitter() as EventEmitter & {
          statusCode: number | null;
          headers: IncomingMessage['headers'];
          resume: () => void;
        };
        incoming.statusCode = 429;
        incoming.headers = {
          'content-type': 'application/json',
          'content-length': '17',
          'retry-after': '120',
          location: 'https://pinned.invalid/next',
        };
        incoming.resume = () => undefined;
        if (callback) callback(incoming as IncomingMessage);
        queueMicrotask(() => {
          incoming.emit('data', Buffer.from('{"error":"slow"}'));
          incoming.emit('end');
        });
      };
      return req;
    }) as typeof https.request);

    const response = await requestPinned('https://pinned.invalid/a.png', ['93.184.215.14'], { timeoutMs: 1000 });
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('120');
    expect(response.headers.get('location')).toBe('https://pinned.invalid/next');
    await expect(response.text()).resolves.toBe('{"error":"slow"}');
  });

  it('rejects an already-aborted request without starting it', async () => {
    const request = vi.spyOn(https, 'request');
    const controller = new AbortController();
    controller.abort(new Error('caller cancelled'));
    await expect(
      requestPinned('https://pinned.invalid/a.png', ['93.184.215.14'], {
        timeoutMs: 1000,
        signal: controller.signal,
      }),
    ).rejects.toThrow('caller cancelled');
    expect(request).not.toHaveBeenCalled();
  });

  it('destroys and rejects an in-flight request when the signal aborts', async () => {
    let destroyed = false;
    vi.spyOn(https, 'request').mockImplementation(((_url, _options, _callback) => {
      const req = new EventEmitter() as EventEmitter & { end: () => void; destroy: (error?: Error) => void };
      req.destroy = (error?: Error) => {
        destroyed = true;
        req.emit('error', error ?? new Error('destroyed'));
        req.emit('close');
      };
      req.end = () => undefined;
      return req;
    }) as typeof https.request);
    const controller = new AbortController();
    const pending = requestPinned('https://pinned.invalid/a.png', ['93.184.215.14'], {
      timeoutMs: 1000,
      signal: controller.signal,
    });
    controller.abort(new Error('caller cancelled'));
    await expect(pending).rejects.toThrow('caller cancelled');
    expect(destroyed).toBe(true);
  });

  it('rejects a response that arrived with no status code', async () => {
    vi.spyOn(https, 'request').mockImplementation(((_url, _options, callback) => {
      const req = new EventEmitter() as EventEmitter & { end: () => void; destroy: (error?: Error) => void };
      let resumed = false;
      req.destroy = (error?: Error) => {
        req.emit('error', error ?? new Error('destroyed'));
        req.emit('close');
      };
      req.end = () => {
        const incoming = new EventEmitter() as EventEmitter & {
          statusCode: number | null;
          headers: IncomingMessage['headers'];
          resume: () => void;
        };
        incoming.statusCode = null;
        incoming.headers = {};
        incoming.resume = () => {
          resumed = true;
        };
        if (callback) callback(incoming as IncomingMessage);
        expect(resumed).toBe(true);
      };
      return req;
    }) as typeof https.request);

    await expect(
      requestPinned('https://pinned.invalid/a.png', ['93.184.215.14'], { timeoutMs: 1000 }),
    ).rejects.toThrow('response had no status');
  });

});

describe('requestPinned response headers, limits and cancellation', () => {
  function fakeRequest(): {
      req: EventEmitter & { end: () => void; destroy: (error?: Error) => void };
      destroy: ReturnType<typeof vi.fn>;
      } {
    const req = new EventEmitter() as EventEmitter & {
      end: () => void;
      destroy: (error?: Error) => void;
    };
    const destroy = vi.fn();
    req.destroy = destroy;
    req.end = () => undefined;
    return { req, destroy };
  }

  it('forwards a Retry-After response header', async () => {
    const incoming = new EventEmitter() as EventEmitter & {
      statusCode: number;
      headers: IncomingMessage['headers'];
      resume: () => void;
    };
    incoming.statusCode = 429;
    incoming.headers = { 'content-type': 'application/json', 'retry-after': '120' };
    incoming.resume = vi.fn();

    vi.spyOn(https, 'request').mockImplementation(((_url, _options, callback) => {
      const { req } = fakeRequest();
      req.end = () => {
        callback?.(incoming as IncomingMessage);
        queueMicrotask(() => incoming.emit('end'));
      };
      return req;
    }) as typeof https.request);

    const response = await requestPinned('https://pinned.invalid/a.png', ['93.184.215.14'], { timeoutMs: 1000 });
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('120');
  });

  it('rejects a response over the byte limit with PinnedResponseTooLargeError and destroys the request', async () => {
    const incoming = new EventEmitter() as EventEmitter & {
      statusCode: number;
      headers: IncomingMessage['headers'];
    };
    incoming.statusCode = 200;
    incoming.headers = { 'content-type': 'text/html' };

    let destroyed: ReturnType<typeof vi.fn> | undefined;
    vi.spyOn(https, 'request').mockImplementation(((_url, _options, callback) => {
      const { req, destroy } = fakeRequest();
      destroyed = destroy;
      req.end = () => {
        callback?.(incoming as IncomingMessage);
        queueMicrotask(() => incoming.emit('data', Buffer.from('1234567890')));
      };
      return req;
    }) as typeof https.request);

    await expect(
      requestPinned('https://pinned.invalid/a.png', ['93.184.215.14'], { timeoutMs: 1000, maxBytes: 5 }),
    ).rejects.toBeInstanceOf(PinnedResponseTooLargeError);
    expect(destroyed).toHaveBeenCalled();
  });

  it('rejects an already aborted signal before opening any request', async () => {
    const request = vi.spyOn(https, 'request');
    const controller = new AbortController();
    controller.abort(new Error('stopped early'));
    await expect(
      requestPinned('https://pinned.invalid/a.png', ['93.184.215.14'], {
        timeoutMs: 1000,
        signal: controller.signal,
      }),
    ).rejects.toThrow('stopped early');
    expect(request).not.toHaveBeenCalled();
  });

  it('destroys an in-flight request and rejects when the signal aborts', async () => {
    let destroyed: ReturnType<typeof vi.fn> | undefined;
    vi.spyOn(https, 'request').mockImplementation(((_url, _options, _callback) => {
      const { req, destroy } = fakeRequest();
      destroyed = destroy;
      return req;
    }) as typeof https.request);

    const controller = new AbortController();
    const pending = requestPinned('https://pinned.invalid/a.png', ['93.184.215.14'], {
      timeoutMs: 1000,
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(destroyed).toHaveBeenCalled();
  });

  it('removes the abort listener once a response settles', async () => {
    const incoming = new EventEmitter() as EventEmitter & {
      statusCode: number;
      headers: IncomingMessage['headers'];
      resume: () => void;
    };
    incoming.statusCode = 200;
    incoming.headers = { 'content-type': 'text/plain' };
    incoming.resume = vi.fn();

    vi.spyOn(https, 'request').mockImplementation(((_url, _options, callback) => {
      const { req } = fakeRequest();
      req.end = () => {
        callback?.(incoming as IncomingMessage);
        queueMicrotask(() => incoming.emit('end'));
      };
      return req;
    }) as typeof https.request);

    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, 'removeEventListener');
    const response = await requestPinned('https://pinned.invalid/a.png', ['93.184.215.14'], {
      timeoutMs: 1000,
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  it('rejects an over-cap success body as too large instead of a plain 413', async () => {
    vi.spyOn(https, 'request').mockImplementation(((_url, _options, callback) => {
      const req = new EventEmitter() as EventEmitter & { end: () => void; destroy: (error?: Error) => void };
      req.destroy = () => undefined;
      req.end = () => {
        const incoming = new EventEmitter() as EventEmitter & {
          statusCode: number;
          headers: IncomingMessage['headers'];
          resume: () => void;
        };
        incoming.statusCode = 200;
        incoming.headers = { 'content-type': 'application/json' };
        incoming.resume = () => undefined;
        if (callback) callback(incoming as IncomingMessage);
        queueMicrotask(() => {
          incoming.emit('data', Buffer.from('{"padding":"0123456789"}'));
          incoming.emit('end');
        });
      };
      return req;
    }) as typeof https.request);

    await expect(
      requestPinned('https://pinned.invalid/instance', ['93.184.215.14'], {
        timeoutMs: 1000,
        maxBytes: 8,
      }),
    ).rejects.toBeInstanceOf(PinnedResponseTooLargeError);
  });
});

describe.each([
  ['bytes', (body: Buffer<ArrayBuffer>) => body],
  ['blob', (body: Buffer<ArrayBuffer>) => new Blob([body.subarray(0, 100), new Blob([body.subarray(100)])])],
])('requestPinned upload sent as %s', (_name, bodyOf) => {
  const BODY = Buffer.from(Uint8Array.from({ length: 5 * 1024 * 1024 + 13 }, (_, index) => (index * 31 + (index >> 8) * 17) % 256));
  let server: http.Server;

  async function listen(handler: (request: IncomingMessage, response: ServerResponse) => void): Promise<string> {
    server = http.createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    return `http://upload.invalid:${address.port}/media`;
  }

  const upload = (url: string, options: { timeoutMs?: number; signal?: AbortSignal } = {}) =>
    requestPinned(url, ['127.0.0.1'], { method: 'POST', headers: { 'Content-Type': 'video/mp4' }, body: bodyOf(BODY), timeoutMs: 5_000, ...options });

  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  it('delivers the exact bytes with their length and no chunked encoding', async () => {
    const received: Buffer[] = [];
    let headers: IncomingMessage['headers'] = {};
    const url = await listen((request, response) => {
      headers = request.headers;
      request.on('data', (chunk: Buffer) => received.push(chunk));
      request.on('end', () => response.end('ok'));
    });
    const response = await upload(url);
    expect(await response.text()).toBe('ok');
    expect(Buffer.concat(received).equals(BODY)).toBe(true);
    expect(headers['content-length']).toBe(String(BODY.length));
    expect(headers['transfer-encoding']).toBeUndefined();
  });

  it('rejects with the socket error when the server drops the connection midway', async () => {
    let requests = 0;
    const url = await listen((request) => {
      requests += 1;
      request.once('data', () => request.socket.resetAndDestroy());
    });
    await expect(upload(url)).rejects.toMatchObject({ code: expect.stringMatching(/^(ECONNRESET|EPIPE)$/) });
    expect(requests).toBe(1);
  });

  it('rejects at the deadline when the server stops reading', async () => {
    const url = await listen((request) => {
      request.pause();
    });
    await expect(upload(url, { timeoutMs: 200 })).rejects.toThrow('timeout');
  });

  it('stops the upload when the caller aborts', async () => {
    const controller = new AbortController();
    const url = await listen((request) => {
      request.on('error', () => undefined);
      request.once('data', () => controller.abort(new Error('caller cancelled')));
    });
    await expect(upload(url, { signal: controller.signal })).rejects.toThrow('caller cancelled');
  });

  it('returns an answer sent before the whole body was read', async () => {
    const url = await listen((request, response) => {
      request.resume();
      response.writeHead(413).end('too large');
    });
    const response = await upload(url);
    expect(response.status).toBe(413);
    expect(await response.text()).toBe('too large');
  });
});

describe('requestPinned blob body read failure', () => {
  it('rejects with the read error instead of waiting for the deadline', async () => {
    const server = http.createServer((request) => {
      request.resume();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    const body = new Blob([Buffer.alloc(1024, 1)]);
    body.slice = () => ({ arrayBuffer: async () => { throw new Error('blob read failed'); } }) as unknown as Blob;
    try {
      await expect(
        requestPinned(`http://upload.invalid:${address.port}/media`, ['127.0.0.1'], {
          method: 'POST', body, timeoutMs: 2_000,
        }),
      ).rejects.toThrow('blob read failed');
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

describe('requestPinned statuses and unread bodies', () => {
  async function withServer(
    handler: (request: IncomingMessage, response: ServerResponse) => void,
    run: (url: string) => Promise<void>,
  ): Promise<void> {
    const server = http.createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    try {
      await run(`http://upload.invalid:${address.port}/media`);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }

  it.each([600, 999])('rejects a response with status %i', async (status) => {
    await withServer(
      (_request, response) => response.writeHead(status).end('body'),
      async (url) => {
        await expect(requestPinned(url, ['127.0.0.1'], { timeoutMs: 2_000 })).rejects.toThrow(
          `response had an unsupported status ${status}`,
        );
      },
    );
  });

  it('answers a 205 with a body as an empty response', async () => {
    await withServer(
      (request) => {
        request.socket.end('HTTP/1.1 205 Reset Content\r\nContent-Length: 4\r\n\r\nbody');
      },
      async (url) => {
        const response = await requestPinned(url, ['127.0.0.1'], { timeoutMs: 2_000 });
        expect(response.status).toBe(205);
        expect(await response.text()).toBe('');
      },
    );
  });

  it('closes the connection of a redirect instead of reading its body', async () => {
    let markClosed: () => void = () => undefined;
    const closed = new Promise<void>((resolve) => {
      markClosed = resolve;
    });
    await withServer(
      (_request, response) => {
        response.on('close', () => markClosed());
        response.writeHead(302, { location: 'https://next.invalid/' });
        response.write('the body never ends');
      },
      async (url) => {
        const response = await requestPinned(url, ['127.0.0.1'], { timeoutMs: 2_000 });
        expect(response.status).toBe(302);
        expect(response.headers.get('location')).toBe('https://next.invalid/');
        await closed;
      },
    );
  });
});
