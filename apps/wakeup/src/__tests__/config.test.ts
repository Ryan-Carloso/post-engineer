import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROUTE_BY_KIND, httpsOrigin, isValidKey, kindOfKey, targetUrlFor } from '../keys';
import { DELIVERY_TIMEOUT_MS, MAX_RETRY_ATTEMPTS, RETRY_BACKOFF_MS, classifyStatus } from '../schedule';
import { constantTimeEqual, signWakeup } from '../signing';

const UUID = '00000000-0000-4000-8000-000000000001';

describe('wrangler.toml', () => {
  const toml = readFileSync(new URL('../../wrangler.toml', import.meta.url), 'utf8');

  it('declares no cron trigger', () => {
    expect(toml).not.toMatch(/\[\s*triggers\s*\]/);
    expect(toml).not.toMatch(/triggers/);
    expect(toml).not.toMatch(/crons/);
  });

  it('binds the Wakeup durable object with a sqlite migration', () => {
    expect(toml).toContain('name = "post-engineer-wakeup"');
    expect(toml).toContain('main = "src/index.ts"');
    expect(toml).toContain('class_name = "Wakeup"');
    expect(toml).toContain('new_sqlite_classes = ["Wakeup"]');
    expect(toml).toContain('[env.preview]');
    expect(toml).not.toMatch(/WAKEUP_API_TOKEN|WAKEUP_SIGNING_SECRET/);
  });
});

describe('no periodic schedule anywhere', () => {
  it('keeps the web app deployment free of cron and schedule keys', () => {
    const raw = readFileSync(new URL('../../../web/vercel.json', import.meta.url), 'utf8');
    const config: unknown = JSON.parse(raw);
    expect(config).toEqual(expect.any(Object));
    const keys = Object.keys(config as Record<string, unknown>);
    expect(keys).not.toContain('crons');
    expect(keys).not.toContain('schedules');
    expect(raw).not.toMatch(/crons|schedules/);
  });

  it('keeps the Worker free of triggers tables, in every environment', () => {
    const toml = readFileSync(new URL('../../wrangler.toml', import.meta.url), 'utf8');
    const tables = toml.split('\n').filter((line) => /^\s*\[/.test(line));
    expect(tables.filter((table) => table.includes('triggers'))).toEqual([]);
    expect(toml).not.toMatch(/crons/);
  });
});

describe('retry schedule', () => {
  it('backs off 30 s, 2 min, 10 min, 30 min, 2 h, 6 h and stops after six retries', () => {
    expect(RETRY_BACKOFF_MS).toEqual([30_000, 120_000, 600_000, 1_800_000, 7_200_000, 21_600_000]);
    expect(MAX_RETRY_ATTEMPTS).toBe(6);
    expect(DELIVERY_TIMEOUT_MS).toBe(30_000);
  });

  it.each([
    [200, 'delivered'],
    [204, 'delivered'],
    [299, 'delivered'],
    [400, 'permanent'],
    [401, 'retry'],
    [403, 'retry'],
    [404, 'retry'],
    [409, 'retry'],
    [429, 'retry'],
    [500, 'retry'],
    [503, 'retry'],
    [302, 'retry'],
  ])('classifies %i as %s', (status, outcome) => {
    expect(classifyStatus(status)).toBe(outcome);
  });

  it('retries every answer but a 400, so a rotated secret or a deploy does not drop the fire', () => {
    const retried = [401, 403, 404, 405, 408, 410, 422, 429, 500, 502, 504];
    expect(retried.filter((status) => classifyStatus(status) === 'permanent')).toEqual([]);
    expect(classifyStatus(400)).toBe('permanent');
  });
});

describe('keys', () => {
  it.each([`slot:${UUID}`, `media:video_upload:${UUID}`, `media:slot_image:${UUID}`, `token:${UUID}`, `metrics:${UUID}`])('accepts %s', (key) => {
    expect(isValidKey(key)).toBe(true);
  });

  it('maps each kind to its fixed route', () => {
    expect(ROUTE_BY_KIND).toEqual({
      slot: '/api/internal/publish-slot',
      media: '/api/internal/expire-media',
      token: '/api/internal/refresh-token',
      metrics: '/api/internal/collect-metrics',
    });
    expect(kindOfKey(`media:slot_image:${UUID}`)).toBe('media');
    expect(() => kindOfKey('slot:x')).toThrow('invalid wakeup key');
  });

  it('builds the target from the configured origin only', () => {
    expect(targetUrlFor(`slot:${UUID}`, 'https://web.example.test')).toBe('https://web.example.test/api/internal/publish-slot');
    expect(targetUrlFor(`token:${UUID}`, 'https://web.example.test/')).toBe('https://web.example.test/api/internal/refresh-token');
    expect(() => targetUrlFor(`slot:${UUID}@evil.example`, 'https://web.example.test')).toThrow('invalid wakeup key');
  });

  it.each(['http://web.example.test', 'https://web.example.test/base', 'https://user:pass@web.example.test', 'not a url', 'https://web.example.test?x=1'])(
    'rejects origin %s',
    (origin) => {
      expect(() => httpsOrigin(origin)).toThrow(/VERCEL_ORIGIN/);
    },
  );
});

describe('signing', () => {
  it('matches the HMAC-SHA256 scheme the web app verifies', async () => {
    const body = '{"key":"slot:00000000-0000-4000-8000-000000000001","at":1700000000000,"version":3}';
    const expected = createHmac('sha256', 'test-secret').update(`1700000000.${body}`).digest('hex');
    const produced = await signWakeup('test-secret', '1700000000', body);
    expect(produced).toBe(expected);
    expect(produced).toBe('450297c648635d10059c049b7d76bde0b00224e4a33e25ed0c737c6ba4af4c4f');
  });

  it('compares tokens without short-circuiting on length', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(constantTimeEqual('ab', 'abc')).toBe(false);
    expect(constantTimeEqual('', 'abc')).toBe(false);
  });
});
