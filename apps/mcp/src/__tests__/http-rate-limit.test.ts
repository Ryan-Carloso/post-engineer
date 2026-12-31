import { describe, it, expect } from 'vitest';
import {
  createHttpRateLimiter,
  createPreAuthIpRateLimiter,
  clientIpKey,
  PRE_AUTH_IP_LIMIT_PER_MINUTE,
  HTTP_RATE_LIMIT_MAX_KEYS,
} from '../http-rate-limit.js';

describe('createHttpRateLimiter', () => {
  it('allows requests up to the limit within one window', () => {
    const limiter = createHttpRateLimiter({ limit: 3, windowMs: 60_000, now: () => 0 });
    expect(limiter.check('user-1').allowed).toBe(true);
    expect(limiter.check('user-1').allowed).toBe(true);
    expect(limiter.check('user-1').allowed).toBe(true);
    const blocked = limiter.check('user-1');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(60);
  });

  it('limits per key, so one subject cannot starve another', () => {
    const limiter = createHttpRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0 });
    expect(limiter.check('user-1').allowed).toBe(true);
    expect(limiter.check('user-1').allowed).toBe(false);
    expect(limiter.check('user-2').allowed).toBe(true);
  });

  it('opens a fresh window once the old window expires', () => {
    let now = 0;
    const limiter = createHttpRateLimiter({ limit: 1, windowMs: 60_000, now: () => now });
    expect(limiter.check('user-1').allowed).toBe(true);
    expect(limiter.check('user-1').allowed).toBe(false);
    now = 60_001;
    expect(limiter.check('user-1').allowed).toBe(true);
  });

  it('keeps the per-subject limiter working alongside the IP limiter', () => {
    const subjectLimiter = createHttpRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0 });
    const ipLimiter = createPreAuthIpRateLimiter({ limit: 5, windowMs: 60_000, now: () => 0 });
    expect(subjectLimiter.check('user-1').allowed).toBe(true);
    expect(subjectLimiter.check('user-1').allowed).toBe(false);
    expect(ipLimiter.check('203.0.113.1').allowed).toBe(true);
  });

  it('never keeps more than maxKeys counters: inserting past the cap evicts the oldest key', () => {
    const limiter = createHttpRateLimiter({ limit: 1, windowMs: 60_000, maxKeys: 3, now: () => 0 });
    expect(limiter.check('a').allowed).toBe(true);
    expect(limiter.check('a').allowed).toBe(false);
    expect(limiter.check('b').allowed).toBe(true);
    expect(limiter.check('c').allowed).toBe(true);
    expect(limiter.check('d').allowed).toBe(true);
    expect(limiter.check('a').allowed).toBe(true);
    expect(limiter.check('d').allowed).toBe(false);
  });

  it('touches a hot key back to newest, so overflow evicts a cold key first', () => {
    const limiter = createHttpRateLimiter({ limit: 2, windowMs: 60_000, maxKeys: 2, now: () => 0 });
    expect(limiter.check('hot').allowed).toBe(true);
    expect(limiter.check('cold').allowed).toBe(true);
    expect(limiter.check('hot').allowed).toBe(true);
    expect(limiter.check('new').allowed).toBe(true);
    expect(limiter.check('hot').allowed).toBe(false);
    expect(limiter.check('cold').allowed).toBe(true);
  });

  it('drops expired counters under cap pressure without a full scan', () => {
    let now = 0;
    const limiter = createHttpRateLimiter({ limit: 1, windowMs: 60_000, maxKeys: 2, now: () => now });
    expect(limiter.check('a').allowed).toBe(true);
    expect(limiter.check('b').allowed).toBe(true);
    now = 61_000;
    expect(limiter.check('c').allowed).toBe(true);
    expect(limiter.check('d').allowed).toBe(true);
    expect(limiter.check('a').allowed).toBe(true);
  });

  it('rejects a non-positive or fractional maxKeys', () => {
    expect(() => createHttpRateLimiter({ limit: 1, windowMs: 60_000, maxKeys: 0 })).toThrow(/maxKeys/);
    expect(() => createHttpRateLimiter({ limit: 1, windowMs: 60_000, maxKeys: -3 })).toThrow(/maxKeys/);
    expect(() => createHttpRateLimiter({ limit: 1, windowMs: 60_000, maxKeys: 1.5 })).toThrow(/maxKeys/);
  });

  it('defaults to a bounded counter map', () => {
    expect(HTTP_RATE_LIMIT_MAX_KEYS).toBeGreaterThan(0);
  });

  it('reports the remaining window seconds while blocked', () => {
    let now = 0;
    const limiter = createHttpRateLimiter({ limit: 1, windowMs: 60_000, now: () => now });
    limiter.check('user-1');
    now = 45_000;
    const blocked = limiter.check('user-1');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(15);
  });
});

describe('createPreAuthIpRateLimiter', () => {
  it('limits per IP so one address cannot starve another', () => {
    const limiter = createPreAuthIpRateLimiter({ limit: 2, windowMs: 60_000, now: () => 0 });
    expect(limiter.check('203.0.113.1').allowed).toBe(true);
    expect(limiter.check('203.0.113.1').allowed).toBe(true);
    expect(limiter.check('203.0.113.1').allowed).toBe(false);
    expect(limiter.check('203.0.113.2').allowed).toBe(true);
  });

  it('defaults to a bounded per-minute limit', () => {
    expect(PRE_AUTH_IP_LIMIT_PER_MINUTE).toBeGreaterThan(0);
    const limiter = createPreAuthIpRateLimiter({ now: () => 0 });
    for (let i = 0; i < PRE_AUTH_IP_LIMIT_PER_MINUTE; i += 1) {
      expect(limiter.check('203.0.113.9').allowed).toBe(true);
    }
    expect(limiter.check('203.0.113.9').allowed).toBe(false);
  });
});

describe('clientIpKey', () => {
  it('uses the socket remote address and normalizes IPv4-mapped IPv6', () => {
    expect(clientIpKey({ socket: { remoteAddress: '203.0.113.7' } } as never)).toBe('203.0.113.7');
    expect(clientIpKey({ socket: { remoteAddress: '::ffff:203.0.113.7' } } as never)).toBe('203.0.113.7');
    expect(clientIpKey({ socket: { remoteAddress: '2001:db8::1' } } as never)).toBe('2001:db8:0:0::/64');
  });

  it('ignores forwarding headers by default, so rotating them cannot mint fresh buckets', () => {
    const req = {
      socket: { remoteAddress: '172.17.0.1' },
      headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.7' },
    };
    expect(clientIpKey(req as never)).toBe('172.17.0.1');
    expect(clientIpKey({ socket: { remoteAddress: '172.17.0.1' }, headers: { 'x-real-ip': '203.0.113.8' } } as never)).toBe('172.17.0.1');
  });

  it('buckets by the last forwarded hop only when proxy headers are trusted', () => {
    const trusted = { trustProxyHeaders: true };
    const req = {
      socket: { remoteAddress: '172.17.0.1' },
      headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.7' },
    };
    expect(clientIpKey(req as never, trusted)).toBe('203.0.113.7');
    expect(clientIpKey({ socket: { remoteAddress: '172.17.0.1' }, headers: { 'x-forwarded-for': ['::ffff:198.51.100.10'] } } as never, trusted)).toBe('198.51.100.10');
    expect(clientIpKey({ socket: { remoteAddress: '172.17.0.1' }, headers: { 'x-real-ip': '203.0.113.8' } } as never, trusted)).toBe('203.0.113.8');
  });

  it('falls back to the socket, then unknown', () => {
    expect(clientIpKey({ socket: { remoteAddress: '203.0.113.7' }, headers: { 'x-forwarded-for': '   ' } } as never, { trustProxyHeaders: true })).toBe('203.0.113.7');
    expect(clientIpKey({ socket: {} } as never)).toBe('unknown');
    expect(clientIpKey({} as never)).toBe('unknown');
  });

  it('groups IPv6 addresses by /64, so two addresses of one subnet share one bucket', () => {
    const first = clientIpKey({ socket: { remoteAddress: '2001:db8:1:2::1' } } as never);
    const second = clientIpKey({ socket: { remoteAddress: '2001:db8:1:2:ffff:eeee:dddd:cccc' } } as never);
    expect(first).toBe('2001:db8:1:2::/64');
    expect(second).toBe(first);
    const other = clientIpKey({ socket: { remoteAddress: '2001:db8:1:3::1' } } as never);
    expect(other).not.toBe(first);
    const limiter = createPreAuthIpRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0 });
    expect(limiter.check(first).allowed).toBe(true);
    expect(limiter.check(second).allowed).toBe(false);
    expect(limiter.check(other).allowed).toBe(true);
  });

  it('maps IPv4-mapped IPv6 in hex form and strips brackets from forwarded values', () => {
    expect(clientIpKey({ socket: { remoteAddress: '::ffff:c0a8:0101' } } as never)).toBe('192.168.1.1');
    const trusted = { trustProxyHeaders: true };
    const req = { socket: { remoteAddress: '172.17.0.1' }, headers: { 'x-forwarded-for': '[2001:db8:1:2::1]' } };
    expect(clientIpKey(req as never, trusted)).toBe('2001:db8:1:2::/64');
  });

  it('leaves malformed IPv6-looking socket values unchanged', () => {
    expect(clientIpKey({ socket: { remoteAddress: '1::2::3' } } as never)).toBe('1::2::3');
  });

  it('still trips the pre-auth limit when X-Forwarded-For rotates from one socket', () => {
    const limiter = createPreAuthIpRateLimiter({ limit: 3, windowMs: 60_000, now: () => 0 });
    for (let i = 0; i < 3; i += 1) {
      const req = { socket: { remoteAddress: '198.51.100.1' }, headers: { 'x-forwarded-for': `203.0.113.${i}` } };
      expect(limiter.check(clientIpKey(req as never)).allowed).toBe(true);
    }
    const req = { socket: { remoteAddress: '198.51.100.1' }, headers: { 'x-forwarded-for': '203.0.113.99' } };
    expect(limiter.check(clientIpKey(req as never)).allowed).toBe(false);
  });
});
