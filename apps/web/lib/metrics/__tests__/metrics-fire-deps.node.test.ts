import { beforeEach, describe, expect, it, vi } from 'vitest';

const collectPostMetrics = vi.fn();
const createUserPostMetricsStore = vi.fn(() => ({ listDuePosts: 'user-store' }));
const syncMetricsAlarm = vi.fn();
const maybeSingle = vi.fn();
const eq = vi.fn(() => ({ maybeSingle }));

vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/posthog-server', () => ({ flushPostHog: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({ from: () => ({ select: () => ({ eq }) }) }),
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
});

describe('createMetricsFireDeps', () => {
  it('collects only that user, with the 240 s budget and the per-user post cap', async () => {
    collectPostMetrics.mockResolvedValue({ checked: 0, recorded: 0, errors: [], truncated: false });
    await createMetricsFireDeps().collect(USER);
    expect(createUserPostMetricsStore).toHaveBeenCalledWith(expect.anything(), USER);
    expect(collectPostMetrics).toHaveBeenCalledWith(expect.objectContaining({
      listDuePosts: 'user-store', budgetMs: 240_000, maxPosts: 500,
    }));
  });

  it('reads the stored alarm version and whether it was confirmed', async () => {
    maybeSingle.mockResolvedValueOnce({ data: { metrics_alarm_version: 4, metrics_alarm_set_at: null }, error: null });
    await expect(createMetricsFireDeps().readAlarmState(USER)).resolves.toEqual({ version: 4, confirmed: false });
    expect(eq).toHaveBeenCalledWith('id', USER);
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(createMetricsFireDeps().readAlarmState(USER)).resolves.toBeNull();
    maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'down' } });
    await expect(createMetricsFireDeps().readAlarmState(USER)).rejects.toThrow('metrics alarm state read failed: down');
  });

  it('re-arms through the alarm planner with the fire flag', async () => {
    syncMetricsAlarm.mockResolvedValue('scheduled');
    await expect(createMetricsFireDeps().rearm(USER, true)).resolves.toBe('scheduled');
    expect(syncMetricsAlarm).toHaveBeenCalledWith(USER, { fired: true });
  });
});
