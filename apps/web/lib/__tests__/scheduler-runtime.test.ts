import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { createSchedulerMock, schedulerHandle, createdDeps } = vi.hoisted(() => {
  const createdDeps: unknown[] = [];
  const schedulerHandle = {
    start: vi.fn(),
    stop: vi.fn(),
  };
  const createSchedulerMock = vi.fn((deps: unknown) => {
    createdDeps.push(deps);
    return schedulerHandle;
  });
  return { createSchedulerMock, schedulerHandle, createdDeps };
});

vi.mock('../scheduler', () => ({ createScheduler: createSchedulerMock }));
vi.mock('../publisher/job', () => ({
  runPublishDueTick: vi.fn().mockResolvedValue(undefined),
  announcePublishScheduler: vi.fn(),
}));
vi.mock('../scheduler-lease', () => ({
  tryAcquireSchedulerLease: vi.fn().mockResolvedValue(true),
  getSchedulerLastSuccess: vi.fn().mockResolvedValue(null),
  recordSchedulerSuccess: vi.fn().mockResolvedValue(undefined),
  releaseSchedulerLease: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({})) }));
vi.mock('../metrics/post-metrics', () => ({
  collectPostMetrics: vi.fn().mockResolvedValue({ errors: [] }),
  createPostMetricsStore: vi.fn(() => ({ store: true })),
}));
vi.mock('../metrics/provider-counters', () => ({ fetchProviderCounters: vi.fn() }));
vi.mock('../metrics/youtube-account-resolution', () => ({ resolveYouTubeMetricsTarget: vi.fn() }));
vi.mock('../analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('../posthog-server', () => ({ flushPostHog: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock('../publisher/slot-media-sweep', () => ({
  sweepExpiredSlotMedia: vi.fn().mockResolvedValue(0),
}));
vi.mock('../post-captions/caption-store', () => ({
  purgeExpiredCaptionText: vi.fn().mockResolvedValue(0),
}));
vi.mock('../videos/signed-upload', () => ({
  sweepExpiredVideoUploads: vi.fn().mockResolvedValue(0),
  createSupabaseVideoUploadStore: vi.fn(() => ({ store: true })),
}));
vi.mock('../videos/upload-storage', () => ({
  createVideoUploadStorage: vi.fn(() => ({ storage: true })),
}));

vi.mock('../social-token-refresh', () => ({
  refreshExpiringSocialTokens: vi.fn().mockResolvedValue({
    refreshed: 1, failed: 0, unauthorized: 0, skipped: 0, truncated: false,
  }),
}));
vi.mock('../social-token-refresh-store', () => ({
  createTokenRefreshStore: vi.fn(() => ({ tokenStore: true })),
}));
vi.mock('../instagram', () => ({
  InstagramService: vi.fn(function InstagramService() {
    return {
      refreshLongLivedToken: vi.fn().mockResolvedValue({ accessToken: 'ig-new', tokenType: 'bearer', expiresIn: 100 }),
    };
  }),
}));
vi.mock('../threads', () => ({
  refreshThreadsToken: vi.fn().mockResolvedValue({ access_token: 'th-new', expires_in: 200 }),
}));
vi.mock('../tumblr', () => ({
  refreshTumblrTokenFromPayload: vi.fn().mockResolvedValue({ accessToken: 'tu-new', refreshToken: 'tu-refresh-2', expiresInSeconds: 2520 }),
}));
vi.mock('../owner-alert-mail', () => ({ notifyAccountBreak: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../dispatch/token-alarm', () => ({ syncTokenAlarm: vi.fn().mockResolvedValue('scheduled') }));
vi.mock('../blogger', () => ({
  refreshBloggerTokenFromPayload: vi.fn().mockResolvedValue({ accessToken: 'bg-new', expiresInSeconds: 300 }),
}));
vi.mock('../account-needs-reconnect', () => ({ markAccountNeedsReconnect: vi.fn().mockResolvedValue(undefined) }));

import { flushPostHog } from '../posthog-server';
import { refreshExpiringSocialTokens } from '../social-token-refresh';
import { createTokenRefreshStore } from '../social-token-refresh-store';
import { refreshThreadsToken } from '../threads';
import { refreshTumblrTokenFromPayload } from '../tumblr';
import { notifyAccountBreak } from '../owner-alert-mail';
import { syncTokenAlarm } from '../dispatch/token-alarm';
import { isUnauthorizedError } from '../account-break';
import { collectPostMetrics, createPostMetricsStore } from '../metrics/post-metrics';
import { logger } from '../logger';
import { announcePublishScheduler, runPublishDueTick } from '../publisher/job';
import { sweepExpiredSlotMedia } from '../publisher/slot-media-sweep';
import { purgeExpiredCaptionText } from '../post-captions/caption-store';
import { getSchedulerLastSuccess, releaseSchedulerLease, tryAcquireSchedulerLease } from '../scheduler-lease';
import { createSupabaseVideoUploadStore, sweepExpiredVideoUploads } from '../videos/signed-upload';
import { createVideoUploadStorage } from '../videos/upload-storage';
import {
  isSchedulerEnabled,
  SCHEDULER_JOBS,
  startInternalScheduler,
} from '../scheduler-jobs';

const REAL_NODE_ENV = process.env.NODE_ENV;
const REAL_FLAG = process.env.SCHEDULER_ENABLED;

function setEnv(name: 'NODE_ENV' | 'SCHEDULER_ENABLED', value: string | undefined): void {
  const env = process.env as Record<string, string | undefined>;
  if (value === undefined) delete env[name];
  else env[name] = value;
}

beforeEach(() => {
  createdDeps.length = 0;
  createSchedulerMock.mockClear();
  schedulerHandle.start.mockClear();
  vi.mocked(collectPostMetrics).mockClear();
  vi.mocked(flushPostHog).mockClear();
  vi.mocked(logger.error).mockClear();
  vi.mocked(logger.info).mockClear();
  vi.mocked(getSchedulerLastSuccess).mockClear();
  vi.mocked(tryAcquireSchedulerLease).mockClear();
  vi.mocked(releaseSchedulerLease).mockClear();
  vi.mocked(sweepExpiredVideoUploads).mockReset();
  vi.mocked(sweepExpiredVideoUploads).mockResolvedValue(0);
  vi.mocked(purgeExpiredCaptionText).mockReset();
  vi.mocked(purgeExpiredCaptionText).mockResolvedValue(0);
  vi.mocked(createSupabaseVideoUploadStore).mockClear();
  vi.mocked(createVideoUploadStorage).mockClear();
});

afterEach(() => {
  setEnv('NODE_ENV', REAL_NODE_ENV);
  setEnv('SCHEDULER_ENABLED', REAL_FLAG);
});

describe('startInternalScheduler', () => {
  it('returns null when disabled (dev/test without the explicit opt-in)', () => {
    delete process.env.SCHEDULER_ENABLED;
    setEnv('NODE_ENV', 'test');
    expect(isSchedulerEnabled()).toBe(false);
    expect(startInternalScheduler()).toBeNull();
    expect(createSchedulerMock).not.toHaveBeenCalled();
  });

  it('builds and starts the scheduler with the configured jobs when opted in', () => {
    process.env.SCHEDULER_ENABLED = 'true';
    const handle = startInternalScheduler();
    expect(handle).toBe(schedulerHandle);
    expect(schedulerHandle.start).toHaveBeenCalledTimes(1);
    expect(createdDeps).toHaveLength(1);
    const deps = createdDeps[0] as { jobs: unknown[] };
    expect(deps.jobs).toEqual(SCHEDULER_JOBS);
  });

  it('post-metrics tick collects with the service store and flushes PostHog', async () => {
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as {
      jobs: Array<{ name: string; run: () => Promise<void> }>;
    };
    const job = deps.jobs.find((j) => j.name === 'post-metrics')!;
    await job.run();

    expect(createPostMetricsStore).toHaveBeenCalledWith({});
    expect(collectPostMetrics).toHaveBeenCalledTimes(1);
    const args = vi.mocked(collectPostMetrics).mock.calls[0][0];
    expect(args).toMatchObject({ store: true, fetchCounters: expect.anything() });
    expect((args as { now: () => Date }).now()).toBeInstanceOf(Date);
    expect(flushPostHog).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('post-metrics tick logs when the report carries errors', async () => {
    vi.mocked(collectPostMetrics).mockResolvedValueOnce({
      checked: 1,
      recorded: 0,
      errors: ['boom'],
      truncated: false,
    });
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as {
      jobs: Array<{ name: string; run: () => Promise<void> }>;
    };
    await deps.jobs.find((j) => j.name === 'post-metrics')!.run();
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('completed with errors'),
      null,
      { errors: ['boom'] },
    );
    expect(flushPostHog).toHaveBeenCalledTimes(1);
  });

  it('post-metrics tick collects the windowed snapshots only and writes no daily series', async () => {
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as { jobs: Array<{ name: string; run: () => Promise<void> }> };
    await deps.jobs.find((j) => j.name === 'post-metrics')!.run();
    expect(collectPostMetrics).toHaveBeenCalledTimes(1);
    expect(SCHEDULER_JOBS.map((job) => job.name)).toContain('post-metrics');
  });

  it('video-upload sweep tick removes expired uploads through the store seam', async () => {
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as {
      jobs: Array<{ name: string; run: () => Promise<void> }>;
    };
    await deps.jobs.find((j) => j.name === 'video-upload-sweep')!.run();

    expect(createSupabaseVideoUploadStore).toHaveBeenCalledTimes(1);
    expect(createVideoUploadStorage).toHaveBeenCalledTimes(1);
    expect(sweepExpiredVideoUploads).toHaveBeenCalledWith({ store: true }, { storage: true }, expect.any(Date));
    expect(sweepExpiredSlotMedia).toHaveBeenCalledWith({}, expect.any(Date));
    expect(logger.info).not.toHaveBeenCalledWith(
      '[scheduler/video-upload-sweep] removed expired uploads',
      expect.anything(),
    );
    expect(logger.info).not.toHaveBeenCalledWith(
      '[scheduler/video-upload-sweep] removed media of finished posts',
      expect.anything(),
    );
  });

  it('video-upload sweep tick logs when it removed media of finished posts', async () => {
    vi.mocked(sweepExpiredSlotMedia).mockResolvedValueOnce(3);
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as {
      jobs: Array<{ name: string; run: () => Promise<void> }>;
    };
    await deps.jobs.find((j) => j.name === 'video-upload-sweep')!.run();
    expect(logger.info).toHaveBeenCalledWith('[scheduler/video-upload-sweep] removed media of finished posts', {
      removed: 3,
    });
  });

  it('video-upload sweep tick purges expired caption text of every user and logs it', async () => {
    vi.mocked(purgeExpiredCaptionText).mockResolvedValueOnce(4);
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as {
      jobs: Array<{ name: string; run: () => Promise<void> }>;
    };
    await deps.jobs.find((j) => j.name === 'video-upload-sweep')!.run();
    expect(purgeExpiredCaptionText).toHaveBeenCalledWith(expect.anything(), expect.any(Date));
    expect(logger.info).toHaveBeenCalledWith('[scheduler/video-upload-sweep] purged expired caption text', {
      purged: 4,
    });
  });

  it('video-upload sweep tick purges caption text even when the upload sweep fails', async () => {
    vi.mocked(sweepExpiredVideoUploads).mockRejectedValueOnce(new Error('storage down'));
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as {
      jobs: Array<{ name: string; run: () => Promise<void> }>;
    };
    await expect(deps.jobs.find((j) => j.name === 'video-upload-sweep')!.run()).rejects.toThrow('storage down');
    expect(purgeExpiredCaptionText).toHaveBeenCalledTimes(1);
  });

  it('video-upload sweep tick still sweeps uploads and logs when the caption purge fails', async () => {
    const failure = new Error('purge down');
    vi.mocked(purgeExpiredCaptionText).mockRejectedValueOnce(failure);
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as {
      jobs: Array<{ name: string; run: () => Promise<void> }>;
    };
    await deps.jobs.find((j) => j.name === 'video-upload-sweep')!.run();
    expect(sweepExpiredVideoUploads).toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      '[scheduler/video-upload-sweep] expired caption text not purged; the next sweep retries',
      failure,
    );
  });

  it('video-upload sweep tick logs when it removed uploads', async () => {
    vi.mocked(sweepExpiredVideoUploads).mockResolvedValueOnce(2);
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as {
      jobs: Array<{ name: string; run: () => Promise<void> }>;
    };
    await deps.jobs.find((j) => j.name === 'video-upload-sweep')!.run();
    expect(logger.info).toHaveBeenCalledWith('[scheduler/video-upload-sweep] removed expired uploads', {
      removed: 2,
    });
  });

  it('acquireLease wiring acquires the lease without reading last success', async () => {
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as {
      acquireLease: (job: string, ttl: number, holder: string) => Promise<{ acquired: boolean }>;
    };
    const result = await deps.acquireLease('post-metrics', 1800, 'h1');
    expect(tryAcquireSchedulerLease).toHaveBeenCalledWith('post-metrics', 1800, 'h1');
    expect(getSchedulerLastSuccess).not.toHaveBeenCalled();
    expect(result).toEqual({ acquired: true });
  });

  it('registers the publish-due job: due every tick, no success event, the publisher tick as its run', () => {
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as {
      jobs: Array<{ name: string; dueAfterMs: number; leaseTtlSeconds: number; successEvent: string | null; run: unknown }>;
    };
    const job = deps.jobs.find((j) => j.name === 'publish-due');
    expect(job).toMatchObject({ dueAfterMs: 0, leaseTtlSeconds: 120, successEvent: null });
    expect(job?.run).toBe(runPublishDueTick);
  });

  it('announces the publish scheduler once when it starts', () => {
    process.env.SCHEDULER_ENABLED = 'true';
    vi.mocked(announcePublishScheduler).mockClear();
    startInternalScheduler();
    expect(announcePublishScheduler).toHaveBeenCalledTimes(1);
  });

  it('announces nothing when the scheduler is disabled', () => {
    process.env.SCHEDULER_ENABLED = 'false';
    vi.mocked(announcePublishScheduler).mockClear();
    expect(startInternalScheduler()).toBeNull();
    expect(announcePublishScheduler).not.toHaveBeenCalled();
  });

  it('wires the lease release to the release RPC', async () => {
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as { releaseLease: unknown };
    expect(deps.releaseLease).toBe(releaseSchedulerLease);
  });

  it('a busy lease returns without reading last success and releases nothing', async () => {
    vi.mocked(tryAcquireSchedulerLease).mockResolvedValueOnce(false);
    vi.mocked(getSchedulerLastSuccess).mockClear();
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as {
      acquireLease: (job: string, ttl: number, holder: string) => Promise<unknown>;
    };
    await expect(deps.acquireLease('post-metrics', 1800, 'h1')).resolves.toEqual({
      acquired: false,
    });
    expect(getSchedulerLastSuccess).not.toHaveBeenCalled();
    expect(releaseSchedulerLease).not.toHaveBeenCalled();
  });

  it('ticks every 60 seconds', () => {
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as { tickMs: number };
    expect(deps.tickMs).toBe(60_000);
  });

  it('the scheduler clock injects the real Date.now', () => {
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as { now: () => number; holder: string };
    expect(deps.now()).toBeTypeOf('number');
    expect(deps.holder).toContain(':');
  });
});

describe('social-token-refresh tick', () => {
  async function runTick() {
    process.env.SCHEDULER_ENABLED = 'true';
    startInternalScheduler();
    const deps = createdDeps[0] as {
      jobs: Array<{ name: string; dueAfterMs: number; run: () => Promise<void> }>;
    };
    const job = deps.jobs.find((j) => j.name === 'social-token-refresh')!;
    await job.run();
    return { job, refreshDeps: vi.mocked(refreshExpiringSocialTokens).mock.calls.at(-1)![0] };
  }

  it('runs daily with the Supabase store, the real break check, and logs the report', async () => {
    const { job, refreshDeps } = await runTick();

    expect(job.dueAfterMs).toBe(24 * 60 * 60 * 1000);
    expect(createTokenRefreshStore).toHaveBeenCalledWith({});
    expect(refreshDeps.store).toEqual({ tokenStore: true });
    expect(refreshDeps.isUnauthorized).toBe(isUnauthorizedError);
    expect(logger.info).toHaveBeenCalledWith('[scheduler/social-token-refresh] completed', {
      refreshed: 1, failed: 0, unauthorized: 0, skipped: 0, truncated: false,
    });
    expect(flushPostHog).toHaveBeenCalled();
  });

  it('maps every provider refresh answer to the shared shape', async () => {
    const { refreshDeps } = await runTick();

    await expect(refreshDeps.refreshers.instagram({ access_token: 'ig-old' }, { id: 'row-1', userId: 'u1', provider: 'instagram', providerAccountId: 'a1', tokens: { access_token: 'x' }, updatedAt: 't' })).resolves.toEqual({ accessToken: 'ig-new', expiresInSeconds: 100 });
    await expect(refreshDeps.refreshers.threads({ access_token: 'th-old' }, { id: 'row-1', userId: 'u1', provider: 'instagram', providerAccountId: 'a1', tokens: { access_token: 'x' }, updatedAt: 't' })).resolves.toEqual({ accessToken: 'th-new', expiresInSeconds: 200 });
    await expect(refreshDeps.refreshers.tumblr({ access_token: 'tu-old', refresh_token: 'tu-refresh-1' }, { id: 'row-1', userId: 'u1', provider: 'instagram', providerAccountId: 'a1', tokens: { access_token: 'x' }, updatedAt: 't' })).resolves.toEqual({ accessToken: 'tu-new', refreshToken: 'tu-refresh-2', expiresInSeconds: 2520 });
    await expect(refreshDeps.refreshers.blogger({ access_token: 'bg-old', refresh_token: 'bg-refresh' }, { id: 'row-1', userId: 'u1', provider: 'instagram', providerAccountId: 'a1', tokens: { access_token: 'x' }, updatedAt: 't' })).resolves.toEqual({ accessToken: 'bg-new', expiresInSeconds: 300 });
    expect(refreshThreadsToken).toHaveBeenCalledWith('th-old');
    expect(refreshTumblrTokenFromPayload).toHaveBeenCalledWith({ access_token: 'tu-old', refresh_token: 'tu-refresh-1' });
  });

  it('re-arms a refreshed token with its provider window', async () => {
    const { refreshDeps } = await runTick();
    const candidate = {
      id: 'row-1', userId: 'u1', provider: 'tumblr' as const, providerAccountId: 'blog-uuid',
      tokens: { access_token: 'old', refresh_token: 'refresh-1' }, updatedAt: 't',
    };
    await refreshDeps.rearm(candidate.id, new Date('2030-01-01T00:42:00.000Z'), candidate.provider);
    expect(vi.mocked(syncTokenAlarm)).toHaveBeenCalledWith('row-1', new Date('2030-01-01T00:42:00.000Z'), 'tumblr');
  });

  it('emails the owner about a dead account through the deduped account-break alert', async () => {
    const { refreshDeps } = await runTick();
    const error = new Error('dead');
    const candidate = {
      id: 'row-1', userId: 'u1', provider: 'instagram' as const, providerAccountId: 'ig-1',
      tokens: { access_token: 'x' }, updatedAt: 't',
    };

    await refreshDeps.reportBroken(candidate, error);

    expect(notifyAccountBreak).toHaveBeenCalledWith({
      userId: 'u1', provider: 'instagram', accountId: 'ig-1', socialAccountId: 'row-1', error,
    });
  });

  it('logs a failed owner alert instead of dropping it', async () => {
    const { refreshDeps } = await runTick();
    const mailError = new Error('smtp down');
    vi.mocked(notifyAccountBreak).mockRejectedValueOnce(mailError);
    const candidate = {
      id: 'row-1', userId: 'u1', provider: 'threads' as const, providerAccountId: 'th-1',
      tokens: { access_token: 'x' }, updatedAt: 't',
    };

    refreshDeps.reportBroken(candidate, new Error('dead'));
    await vi.waitFor(() => {
      expect(logger.error).toHaveBeenCalledWith('[token-refresh] owner alert failed', mailError);
    });
  });
});
