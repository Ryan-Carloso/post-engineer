import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RESPONSE_OVERFLOW_HEADER, requestPinned } from '../pinned-request';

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

  it('resolves a synthetic 413 on overflow without throwing when more data or end arrives', async () => {
    vi.spyOn(https, 'request').mockImplementation(((_url, _options, callback) => {
      const req = new EventEmitter() as EventEmitter & { end: () => void; destroy: (error?: Error) => void };
      req.destroy = (error?: Error) => {
        req.emit('error', error ?? new Error('destroyed'));
        req.emit('close');
      };
      req.end = () => {
        const incoming = new EventEmitter() as EventEmitter & {
          statusCode: number;
          headers: IncomingMessage['headers'];
          resume: () => void;
        };
        incoming.statusCode = 200;
        incoming.headers = {};
        incoming.resume = () => undefined;
        if (callback) callback(incoming as IncomingMessage);
        incoming.emit('data', Buffer.alloc(4));
        incoming.emit('data', Buffer.alloc(4));
        incoming.emit('data', Buffer.alloc(4));
        expect(() => incoming.emit('end')).not.toThrow();
      };
      return req;
    }) as typeof https.request);

    const response = await requestPinned('https://pinned.invalid/a.png', ['93.184.215.14'], {
      timeoutMs: 1000,
      maxBytes: 4,
    });
    expect(response.status).toBe(413);
    expect(response.headers.get(RESPONSE_OVERFLOW_HEADER)).toBe('1');
  });

  it('marks an over-cap success body as too large instead of a plain 413', async () => {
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

    const response = await requestPinned('https://pinned.invalid/instance', ['93.184.215.14'], {
      timeoutMs: 1000,
      maxBytes: 8,
    });
    expect(response.status).toBe(413);
    expect(response.headers.get(RESPONSE_OVERFLOW_HEADER)).toBe('1');
    await expect(response.text()).resolves.toBe('');
  });
});
