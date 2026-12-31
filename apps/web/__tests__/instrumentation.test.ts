import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { schedulerJobsMock } = vi.hoisted(() => ({
  schedulerJobsMock: {
    isSchedulerEnabled: vi.fn(),
    startInternalScheduler: vi.fn(),
  },
}));

vi.mock('@/lib/version', () => ({
  getBuildInfo: () => ({ commit: undefined }),
  formatBuildInfo: () => 'test-build',
}));
vi.mock('@/lib/posthog-server', () => ({
  getPostHogServer: vi.fn(),
  flushPostHog: vi.fn().mockResolvedValue(undefined),
  setPostHogFlushScheduler: vi.fn(),
}));
vi.mock('@/lib/after-or-await', () => ({ afterResponseOrAwait: vi.fn() }));
vi.mock('@/lib/scheduler-jobs', () => schedulerJobsMock);
vi.mock('@/lib/schema-drift', () => ({ reportSchemaDrift: vi.fn().mockResolvedValue(undefined) }));

import { register, onRequestError } from '@/instrumentation';
import { REQUIRED_SERVER_ENV } from '@/lib/server-env';
import { getPostHogServer, setPostHogFlushScheduler } from '@/lib/posthog-server';
import { afterResponseOrAwait } from '@/lib/after-or-await';
import { reportSchemaDrift } from '@/lib/schema-drift';

describe('onRequestError', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('captures the unhandled request error to PostHog with request context', async () => {
    const captureException = vi.fn();
    (getPostHogServer as ReturnType<typeof vi.fn>).mockReturnValue({ captureException });
    const error = new Error('SSR render boom');

    await onRequestError(
      error,
      { path: '/api/schedule', method: 'POST' },
      { routerKind: 'App Router' },
    );

    expect(captureException).toHaveBeenCalledTimes(1);
    const [captured, props] = (captureException as ReturnType<typeof vi.fn>).mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    expect(captured).toMatchObject({ name: 'Error', message: 'SSR render boom' });
    expect(props).toMatchObject({
      path: '/api/schedule',
      method: 'POST',
      routerKind: 'App Router',
    });
  });

  it('keeps the query string and secret values out of the report', async () => {
    const captureException = vi.fn();
    (getPostHogServer as ReturnType<typeof vi.fn>).mockReturnValue({ captureException });
    const cause = new Error('client_secret=cause-value-3');
    const error = new Error('exchange failed: access_token=message-value-2', { cause });
    error.name = 'OAuthError';

    await onRequestError(
      error,
      { path: '/api/auth/callback?code=query-value-1&state=abc', method: 'GET' },
      { routerKind: 'App Router' },
    );

    const [captured, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    expect(props.path).toBe('/api/auth/callback');
    expect(captured.name).toBe('OAuthError');
    expect(captured.message).toBe('exchange failed: access_token=[redacted]');
    expect(captured.stack).toContain('instrumentation.test.ts');
    expect((captured.cause as Error).message).toBe('client_secret=[redacted]');
    const sent = [
      JSON.stringify(props),
      captured.message,
      captured.stack,
      (captured.cause as Error).message,
      (captured.cause as Error).stack,
    ].join('\n');
    expect(sent).not.toMatch(/query-value-1|message-value-2|cause-value-3/);
    expect(error.message).toContain('message-value-2');
  });

  it('does nothing (never throws) when PostHog is not configured', async () => {
    (getPostHogServer as ReturnType<typeof vi.fn>).mockReturnValue(null);
    await expect(
      onRequestError(new Error('x'), { path: '/p', method: 'GET' }, { routerKind: 'App Router' }),
    ).resolves.toBeUndefined();
  });

  it('never throws even if capture throws', async () => {
    (getPostHogServer as ReturnType<typeof vi.fn>).mockReturnValue({
      captureException: () => {
        throw new Error('posthog down');
      },
    });
    await expect(
      onRequestError(new Error('x'), { path: '/p', method: 'GET' }, { routerKind: 'App Router' }),
    ).resolves.toBeUndefined();
  });

  it('accepts non-Error values without throwing', async () => {
    const captureException = vi.fn();
    (getPostHogServer as ReturnType<typeof vi.fn>).mockReturnValue({ captureException });
    await expect(
      onRequestError('string failure', { path: '/p', method: 'GET' }, { routerKind: 'App Router' }),
    ).resolves.toBeUndefined();
    expect(captureException).toHaveBeenCalledTimes(1);
    const [captured] = (captureException as ReturnType<typeof vi.fn>).mock.calls[0] as [unknown];
    expect(captured).toBeInstanceOf(Error);
    expect((captured as Error).message).toContain('string failure');
  });
});

describe('register() scheduler startup', () => {
  const REAL_NEXT_RUNTIME = process.env.NEXT_RUNTIME;

  beforeEach(() => {
    schedulerJobsMock.isSchedulerEnabled.mockReset().mockReturnValue(false);
    schedulerJobsMock.startInternalScheduler.mockReset().mockReturnValue(null);
    for (const name of REQUIRED_SERVER_ENV) vi.stubEnv(name, 'test-env-value');
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 1).toString('base64'));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    if (REAL_NEXT_RUNTIME === undefined) {
      delete (process.env as Record<string, unknown>).NEXT_RUNTIME;
    } else {
      (process.env as Record<string, string>).NEXT_RUNTIME = REAL_NEXT_RUNTIME;
    }
  });

  it('starts the scheduler in the nodejs runtime when enabled', async () => {
    (process.env as Record<string, string>).NEXT_RUNTIME = 'nodejs';
    schedulerJobsMock.isSchedulerEnabled.mockReturnValue(true);
    await register();
    expect(schedulerJobsMock.startInternalScheduler).toHaveBeenCalledTimes(1);
  });

  it('flushes PostHog through after() in the nodejs runtime', async () => {
    (process.env as Record<string, string>).NEXT_RUNTIME = 'nodejs';
    vi.mocked(setPostHogFlushScheduler).mockClear();
    await register();
    expect(setPostHogFlushScheduler).toHaveBeenCalledWith(afterResponseOrAwait);
  });

  it('does not start the scheduler in the nodejs runtime when the gate says off', async () => {
    (process.env as Record<string, string>).NEXT_RUNTIME = 'nodejs';
    schedulerJobsMock.isSchedulerEnabled.mockReturnValue(false);
    await register();
    expect(schedulerJobsMock.startInternalScheduler).not.toHaveBeenCalled();
  });

  it('checks for schema drift at boot in the nodejs runtime in production (issue #308)', async () => {
    (process.env as Record<string, string>).NEXT_RUNTIME = 'nodejs';
    vi.stubEnv('NODE_ENV', 'production');
    vi.mocked(reportSchemaDrift).mockClear();
    await register();
    expect(reportSchemaDrift).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });

  it('skips the schema drift check outside production', async () => {
    (process.env as Record<string, string>).NEXT_RUNTIME = 'nodejs';
    vi.stubEnv('NODE_ENV', 'development');
    vi.mocked(reportSchemaDrift).mockClear();
    await register();
    expect(reportSchemaDrift).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('never runs the schema drift check in the edge runtime', async () => {
    (process.env as Record<string, string>).NEXT_RUNTIME = 'edge';
    vi.stubEnv('NODE_ENV', 'production');
    vi.mocked(reportSchemaDrift).mockClear();
    await register();
    expect(reportSchemaDrift).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('never touches the scheduler in the edge runtime', async () => {
    (process.env as Record<string, string>).NEXT_RUNTIME = 'edge';
    schedulerJobsMock.isSchedulerEnabled.mockReturnValue(true);
    await register();
    expect(schedulerJobsMock.isSchedulerEnabled).not.toHaveBeenCalled();
    expect(schedulerJobsMock.startInternalScheduler).not.toHaveBeenCalled();
  });

  it('refuses to boot in the nodejs runtime when a required env var is missing', async () => {
    (process.env as Record<string, string>).NEXT_RUNTIME = 'nodejs';
    delete (process.env as Record<string, unknown>).SUPABASE_SERVICE_ROLE_KEY;
    await expect(register()).rejects.toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
    expect(schedulerJobsMock.startInternalScheduler).not.toHaveBeenCalled();
  });
});
