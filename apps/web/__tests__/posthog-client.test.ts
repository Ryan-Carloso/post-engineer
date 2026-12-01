import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const initArgs: unknown[][] = [];

vi.mock('posthog-js', () => ({
  default: {
    init: (...args: unknown[]) => {
      initArgs.push(args);
    },
  },
}));

import { DEFAULT_POSTHOG_HOST } from '@/lib/posthog-config';

const misconfiguredHost = 'phc_notARealProjectKey0000000000000000000000000';

async function loadClientPosthog(host: string | undefined): Promise<(typeof import('@/lib/posthog-client'))['initClientPosthog']> {
  vi.resetModules();
  initArgs.length = 0;
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test_key');
  if (host === undefined) {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', undefined);
  } else {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', host);
  }
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const imported = await import('@/lib/posthog-client');
  return imported.initClientPosthog;
}

function lastApiHost(): unknown {
  const options = initArgs[0]?.[1] as { api_host?: unknown };
  return options?.api_host;
}

describe('initClientPosthog PostHog host', () => {
  beforeEach(() => {
    initArgs.length = 0;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('passes the default ingest host when no host is configured', async () => {
    const initClientPosthog = await loadClientPosthog(undefined);
    initClientPosthog();
    expect(lastApiHost()).toBe(DEFAULT_POSTHOG_HOST);
  });

  it('passes the default ingest host for the documented empty value', async () => {
    const initClientPosthog = await loadClientPosthog('');
    initClientPosthog();
    expect(lastApiHost()).toBe(DEFAULT_POSTHOG_HOST);
  });

  it('rejects a project API key used as the host', async () => {
    const initClientPosthog = await loadClientPosthog(misconfiguredHost);
    initClientPosthog();
    expect(lastApiHost()).toBe(DEFAULT_POSTHOG_HOST);
  });

  it('never logs the rejected host value', async () => {
    const initClientPosthog = await loadClientPosthog(misconfiguredHost);
    initClientPosthog();
    const warnings = vi
      .mocked(console.warn)
      .mock.calls.map((call) => call.map(String).join(' '))
      .join('\n');
    expect(warnings).toContain('NEXT_PUBLIC_POSTHOG_HOST');
    expect(warnings).not.toContain(misconfiguredHost);
  });

  it.each([
    ['a bare host without scheme', 'eu.i.posthog.com'],
    ['a non-http scheme', 'javascript:alert(1)'],
  ])('rejects %s', async (_label, host) => {
    const initClientPosthog = await loadClientPosthog(host);
    initClientPosthog();
    expect(lastApiHost()).toBe(DEFAULT_POSTHOG_HOST);
  });

  it('honors a valid custom self-hosted URL', async () => {
    const initClientPosthog = await loadClientPosthog('https://posthog.internal.example:8000');
    initClientPosthog();
    expect(lastApiHost()).toBe('https://posthog.internal.example:8000');
  });

  it('rejects a remote http host', async () => {
    const initClientPosthog = await loadClientPosthog('http://posthog.internal.example:8000');
    initClientPosthog();
    expect(lastApiHost()).toBe(DEFAULT_POSTHOG_HOST);
  });

  it('still allows a loopback http host', async () => {
    const initClientPosthog = await loadClientPosthog('http://localhost:8000');
    initClientPosthog();
    expect(lastApiHost()).toBe('http://localhost:8000');
  });

  it('warns and never initializes when no key is configured', async () => {
    vi.resetModules();
    initArgs.length = 0;
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { initClientPosthog } = await import('@/lib/posthog-client');
    initClientPosthog();
    expect(initArgs).toHaveLength(0);
    expect(vi.mocked(console.warn).mock.calls.map((call) => call.map(String).join(' ')).join('\n')).toContain(
      'NEXT_PUBLIC_POSTHOG_KEY',
    );
  });

  it('initializes only once across repeated calls', async () => {
    const initClientPosthog = await loadClientPosthog(undefined);
    initClientPosthog();
    initClientPosthog();
    expect(initArgs).toHaveLength(1);
  });
});
