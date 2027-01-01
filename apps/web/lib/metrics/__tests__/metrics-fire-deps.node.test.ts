import { beforeEach, describe, expect, it, vi } from 'vitest';

const collectPostMetrics = vi.fn();
const createUserPostMetricsStore = vi.fn(() => ({ listDuePosts: 'user-store' }));
const syncMetricsAlarm = vi.fn();
const collectUserCaptions = vi.fn();
const evaluateUserExperiments = vi.fn();
const purgeExpiredCaptionText = vi.fn();

const claimRows: { rows: unknown[]; error: { message: string } | null } = { rows: [], error: null };
const claimPatch: Array<Record<string, unknown>> = [];
const claimFilters: Array<[string, unknown]> = [];
const readState = { data: null as unknown, error: null as { message: string } | null };
const readFilters: Array<[string, unknown]> = [];

const claimBuilder = {
  eq(column: string, value: unknown) {
    claimFilters.push([column, value]);
    return claimBuilder;
  },
  select() {
    return Promise.resolve({ data: claimRows.rows, error: claimRows.error });
  },
};
const readBuilder = {
  eq(column: string, value: unknown) {
    readFilters.push([column, value]);
    return { maybeSingle: () => Promise.resolve({ data: readState.data, error: readState.error }) };
  },
};

const reportBrokenAccount = vi.fn(async () => undefined);
vi.mock('@/lib/account-broken', () => ({ reportBrokenAccount: (...args: unknown[]) => reportBrokenAccount(...(args as [])) }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/posthog-server', () => ({ flushPostHog: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({
    from: () => ({
      update: (patch: Record<string, unknown>) => {
        claimPatch.push(patch);
        return claimBuilder;
      },
      select: () => readBuilder,
    }),
  }),
}));
vi.mock('@/lib/post-captions/caption-deps', () => ({
  collectUserCaptions: (...args: unknown[]) => collectUserCaptions(...args),
}));
vi.mock('@/lib/experiments/ab-run', () => ({
  evaluateUserExperiments: (...args: unknown[]) => evaluateUserExperiments(...args),
}));
vi.mock('@/lib/post-captions/caption-store', () => ({
  purgeExpiredCaptionText: (...args: unknown[]) => purgeExpiredCaptionText(...args),
}));
vi.mock('../metrics-alarm', () => ({ syncMetricsAlarm: (...args: unknown[]) => syncMetricsAlarm(...args) }));
vi.mock('../provider-counters', () => ({ fetchProviderCounters: vi.fn() }));
vi.mock('../youtube-account-resolution', () => ({ resolveYouTubeMetricsTarget: vi.fn() }));
vi.mock('../post-metrics', () => ({
  collectPostMetrics: (...args: unknown[]) => collectPostMetrics(...args),
  createUserPostMetricsStore: (...args: unknown[]) => createUserPostMetricsStore(...args as []),
}));

import { createMetricsFireDeps } from '../metrics-fire-deps';

const USER = '00000000-0000-4000-8000-0000000000aa';

beforeEach(() => {
  vi.clearAllMocks();
  claimRows.rows = [];
  claimRows.error = null;
  claimPatch.length = 0;
  claimFilters.length = 0;
  readFilters.length = 0;
  readState.data = null;
  readState.error = null;
});

describe('createMetricsFireDeps', () => {
  it('marks the account and tells the owner when the network refuses its credential', async () => {
    await createMetricsFireDeps().collect(USER);
    const { reportDeadAccount } = collectPostMetrics.mock.calls[0]?.[0] as {
      reportDeadAccount: (userId: string, target: unknown, error: unknown) => Promise<void>;
    };
    const error = new Error('refused');
    await reportDeadAccount(USER, { provider: 'facebook', accountId: 'page-1', externalId: 'video-1' }, error);
    expect(reportBrokenAccount).toHaveBeenCalledWith({ userId: USER, provider: 'facebook', accountId: 'page-1' }, error);
  });

  it('claims by moving the version the fire carries, in one conditional update', async () => {
    claimRows.rows = [{ metrics_alarm_version: 5 }];
    await expect(createMetricsFireDeps().claim(USER, 4)).resolves.toEqual({ outcome: 'claimed' });
    expect(claimPatch).toEqual([{ metrics_alarm_version: 5, metrics_alarm_set_at: null }]);
    expect(claimFilters).toEqual([['id', USER], ['metrics_alarm_version', 4]]);
    expect(readFilters).toEqual([]);
  });

  it('reports a lost claim as stale, with whether the newer alarm was confirmed', async () => {
    readState.data = { metrics_alarm_set_at: null };
    await expect(createMetricsFireDeps().claim(USER, 4)).resolves.toEqual({ outcome: 'stale', confirmed: false });
    readState.data = { metrics_alarm_set_at: '2026-12-01T00:00:00Z' };
    await expect(createMetricsFireDeps().claim(USER, 4)).resolves.toEqual({ outcome: 'stale', confirmed: true });
    expect(readFilters).toEqual([['id', USER], ['id', USER]]);
  });

  it('reports a profile that is gone as missing', async () => {
    readState.data = null;
    await expect(createMetricsFireDeps().claim(USER, 4)).resolves.toEqual({ outcome: 'missing' });
  });

  it('throws instead of guessing when the claim or the read fails', async () => {
    claimRows.error = { message: 'down' };
    await expect(createMetricsFireDeps().claim(USER, 4)).rejects.toThrow('metrics fire claim failed: down');
    claimRows.error = null;
    readState.error = { message: 'down' };
    await expect(createMetricsFireDeps().claim(USER, 4)).rejects.toThrow('metrics alarm state read failed: down');
  });

  it('collects only that user, with the 240 s budget and the per-user post cap', async () => {
    collectPostMetrics.mockResolvedValue({ checked: 0, recorded: 0, errors: [], truncated: false });
    await createMetricsFireDeps().collect(USER);
    expect(createUserPostMetricsStore).toHaveBeenCalledWith(expect.anything(), USER);
    expect(collectPostMetrics).toHaveBeenCalledWith(expect.objectContaining({
      listDuePosts: 'user-store', budgetMs: 240_000, maxPosts: 500,
    }));
  });

  it('collects that user\'s captions with the service client and the deadline it is given', async () => {
    collectUserCaptions.mockResolvedValue({ saved: 0, deferred: 0, errors: 0 });
    const deadline = new Date(5_000);
    await createMetricsFireDeps().collectCaptions(USER, deadline);
    expect(collectUserCaptions).toHaveBeenCalledWith(expect.anything(), USER, deadline);
  });

  it('evaluates that user\'s tests with the service client and the logger', async () => {
    evaluateUserExperiments.mockResolvedValue({ running: 0, finished: 0, errors: 0, deferred: 0 });
    const deadline = new Date(9_000);
    await expect(createMetricsFireDeps().evaluateExperiments(USER, deadline)).resolves.toEqual({ running: 0, finished: 0, errors: 0, deferred: 0 });
    expect(evaluateUserExperiments).toHaveBeenCalledWith(expect.anything(), USER, expect.objectContaining({ error: expect.any(Function) }), deadline);
  });

  it('purges expired caption text of every user with the service client', async () => {
    purgeExpiredCaptionText.mockResolvedValue(2);
    const now = new Date(7_000);
    await expect(createMetricsFireDeps().purgeCaptionText(now)).resolves.toBe(2);
    expect(purgeExpiredCaptionText).toHaveBeenCalledWith(expect.anything(), now);
  });

  it('re-arms through the alarm planner with the fire flag', async () => {
    syncMetricsAlarm.mockResolvedValue('scheduled');
    await expect(createMetricsFireDeps().rearm(USER, true)).resolves.toBe('scheduled');
    expect(syncMetricsAlarm).toHaveBeenCalledWith(USER, { fired: true });
  });
});
