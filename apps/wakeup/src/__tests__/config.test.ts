import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROUTE_BY_KIND, httpsOrigin, isValidKey, kindOfKey, targetUrlFor } from '../keys';
import { DELIVERY_TIMEOUT_MS, RETRY_BACKOFF_MS, classifyStatus, retryDelayMs } from '../schedule';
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

type Sections = Map<string, string[]>;

function tomlSections(text: string): Sections {
  const sections: Sections = new Map();
  let open: string | null = null;
  for (const line of text.split('\n')) {
    const header = /^\[\[?(.+?)]]?\s*$/.exec(line);
    if (header !== null) {
      open = header[1];
      const bodies = sections.get(open);
      if (bodies === undefined) {
        sections.set(open, ['']);
      } else {
        bodies.push('');
      }
      continue;
    }
    const bodies = open === null ? undefined : sections.get(open);
    if (bodies === undefined) {
      continue;
    }
    bodies[bodies.length - 1] = `${bodies[bodies.length - 1]}${line.trim()}\n`;
  }
  return sections;
}

function entriesOf(sections: Sections, name: string): string[] {
  return (sections.get(name) ?? []).map((body) =>
    body.split('\n').map((line) => line.trim()).filter((line) => line.length > 0).join(' '),
  );
}

function missingEnvironmentCopies(text: string): string[] {
  const sections = tomlSections(text);
  const problems: string[] = [];
  const environments = [...sections.keys()].filter((name) => /^env\.[^.]+$/.test(name));
  for (const table of ['durable_objects.bindings', 'migrations', 'vars']) {
    const top = entriesOf(sections, table);
    if (top.length === 0) problems.push(`${table} is not declared for the Worker itself`);
    for (const environment of environments) {
      const copy = entriesOf(sections, `${environment}.${table}`);
      if (JSON.stringify(copy) !== JSON.stringify(top)) {
        problems.push(`${environment} does not repeat ${table}, which Wrangler does not inherit`);
      }
    }
  }
  return problems;
}

describe('wrangler environments', () => {
  it('repeats every key Wrangler does not inherit in [env.preview]', () => {
    const toml = readFileSync(new URL('../../wrangler.toml', import.meta.url), 'utf8');
    expect(tomlSections(toml).has('env.preview')).toBe(true);
    expect(missingEnvironmentCopies(toml)).toEqual([]);
  });

  it('fails when an environment drops the migration or the durable object binding', () => {
    const complete = [
      '[[durable_objects.bindings]]\nname = "WAKEUP"\nclass_name = "Wakeup"\n',
      '[[migrations]]\ntag = "v1"\nnew_sqlite_classes = ["Wakeup"]\n',
      '[vars]\nVERCEL_ORIGIN = "https://example.invalid"\n',
      '[env.preview]\nname = "post-engineer-wakeup-preview"\n',
      '[[env.preview.durable_objects.bindings]]\nname = "WAKEUP"\nclass_name = "Wakeup"\n',
      '[[env.preview.migrations]]\ntag = "v1"\nnew_sqlite_classes = ["Wakeup"]\n',
      '[env.preview.vars]\nVERCEL_ORIGIN = "https://example.invalid"\n',
    ];
    expect(missingEnvironmentCopies(complete.join('\n'))).toEqual([]);
    const withoutMigration = complete.filter((line) => !line.startsWith('[[env.preview.migrations]]'));
    expect(missingEnvironmentCopies(withoutMigration.join('\n'))).toEqual([
      'env.preview does not repeat migrations, which Wrangler does not inherit',
    ]);
    const withoutBinding = complete.filter((line) => !line.startsWith('[[env.preview.durable_objects.bindings]]'));
    expect(missingEnvironmentCopies(withoutBinding.join('\n'))).toEqual([
      'env.preview does not repeat durable_objects.bindings, which Wrangler does not inherit',
    ]);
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
  it('backs off 30 s, 2 min, 10 min, 30 min, 2 h, 6 h and then keeps the 6 h step forever', () => {
    expect(RETRY_BACKOFF_MS).toEqual([30_000, 120_000, 600_000, 1_800_000, 7_200_000, 21_600_000]);
    expect([1, 2, 3, 4, 5, 6, 7, 8, 100].map(retryDelayMs)).toEqual([
      30_000, 120_000, 600_000, 1_800_000, 7_200_000, 21_600_000, 21_600_000, 21_600_000, 21_600_000,
    ]);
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
