import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const scheduledTasks: Array<() => Promise<void>> = [];
let afterAvailable = true;

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({
  after: (task: () => Promise<void>) => {
    if (!afterAvailable) throw new Error('`after` was called outside a request scope.');
    scheduledTasks.push(task);
  },
}));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/upload/handlers', () => ({ getAuthenticatedClient: vi.fn(async () => 'client') }));
vi.mock('@/lib/youtube-analytics', () => ({
  analyticsDate: (date: Date) => date.toISOString().slice(0, 10),
  queryVideoDailySeries: vi.fn(),
}));
vi.mock('../provider-counters', () => ({ fetchLiveCounters: vi.fn() }));
vi.mock('../youtube-account-resolution', () => ({
  resolveYouTubeMetricsTarget: vi.fn(async (_userId: string, target: unknown) => target),
}));

import { liveCountsFor, loadLivePosts, youtubeSeriesFor } from '../live-counts-store';
import { fetchLiveCounters } from '../provider-counters';
import { queryVideoDailySeries } from '@/lib/youtube-analytics';
import { logger } from '@/lib/logger';
import { METRICS_NONE } from '../metrics-query';

const PERSONA = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const YT = { provider: 'youtube', accountId: 'yt', status: 'published', videoUrl: 'https://www.youtube.com/shorts/abc123' };

type Result = { data: unknown; error: unknown };

function fakeClient(tables: Record<string, Result>, rpcResult: Result = { data: [], error: null }) {
  const updates: Array<{ values: Record<string, unknown>; filters: unknown[][] }> = [];
  const builder = (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'not', 'in', 'order']) chain[method] = () => chain;
    chain.limit = async () => tables[table] ?? { data: [], error: null };
    chain.update = (values: Record<string, unknown>) => {
      const entry = { values, filters: [] as unknown[][] };
      updates.push(entry);
      const updateChain: Record<string, unknown> = {
        eq: (...args: unknown[]) => {
          entry.filters.push(args);
          return updateChain;
        },
        then: (resolve: (value: Result) => void) => resolve({ data: null, error: null }),
      };
      return updateChain;
    };
    return chain;
  };
  const rpc = vi.fn(async () => rpcResult);
  return { client: { from: vi.fn(builder), rpc } as unknown as SupabaseClient, rpc, updates };
}

const POSTS = {
  data: [
    { id: 'own', schedule_id: 's-own', published_at: '2026-12-01T00:00:00.000Z', publish_outcomes: [YT] },
    { id: 'other', schedule_id: 's-other', published_at: '2026-12-01T00:00:00.000Z', publish_outcomes: [YT] },
    { id: 'orphan', schedule_id: null, published_at: '2026-12-01T00:00:00.000Z', publish_outcomes: 'junk' },
    { id: 'undated', schedule_id: null, published_at: null, publish_outcomes: [] },
  ],
  error: null,
};
const SCHEDULES = { data: [{ id: 's-own', persona_id: PERSONA }, { id: 's-other', persona_id: OTHER }], error: null };

beforeEach(() => {
  vi.clearAllMocks();
  scheduledTasks.length = 0;
  afterAvailable = true;
});

describe('loadLivePosts', () => {
  it('keeps published posts in the requested persona filter and includes persona-less posts unfiltered', async () => {
    const { client } = fakeClient({ scheduled_posts: POSTS, schedules: SCHEDULES });
    const all = await loadLivePosts(client, 'user-1', { personaId: null });
    expect(all.map((post) => post.id)).toEqual(['own', 'other', 'orphan']);
    expect(all[2]?.outcomes).toEqual([]);
    const persona = await loadLivePosts(client, 'user-1', { personaId: PERSONA });
    expect(persona.map((post) => post.id)).toEqual(['own']);
    const none = await loadLivePosts(client, 'user-1', { personaId: METRICS_NONE });
    expect(none.map((post) => post.id)).toEqual(['orphan']);
  });

  it('scopes the posts scan to the persona schedules before applying the limit', async () => {
    const inCalls: Array<{ table: string; column: string; values: unknown[] }> = [];
    const builder = (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'not', 'order']) chain[method] = () => chain;
      chain.in = (column: string, values: unknown[]) => {
        inCalls.push({ table, column, values });
        return chain;
      };
      chain.limit = async () => (table === 'schedules' ? { data: [{ id: 's-own', persona_id: PERSONA }], error: null } : POSTS);
      return chain;
    };
    const client = { from: vi.fn(builder), rpc: vi.fn(async () => ({ data: [], error: null })) } as unknown as SupabaseClient;
    const persona = await loadLivePosts(client, 'user-1', { personaId: PERSONA });
    expect(persona.map((post) => post.id)).toEqual(['own']);
    expect(inCalls).toContainEqual({ table: 'scheduled_posts', column: 'schedule_id', values: ['s-own'] });
  });

  it('throws when the posts read fails', async () => {
    const { client } = fakeClient({ scheduled_posts: { data: null, error: { message: 'down' } } });
    await expect(loadLivePosts(client, 'user-1', { personaId: null })).rejects.toThrow('live posts lookup failed: down');
  });
});

describe('liveCountsFor', () => {
  it('claims with a one hour minimum age, reads the stale target and stores the new reading', async () => {
    vi.mocked(fetchLiveCounters).mockResolvedValue({ views: 77, likes: 1, comments: 0, saves: null });
    const latest = {
      data: [{
        post_id: 'own', provider: 'youtube', account_id: 'yt', external_id: 'abc123',
        views: 77, likes: 1, comments: 0, saves: null, fetched_at: '2026-12-02T00:00:00.000Z',
      }],
      error: null,
    };
    const { client, rpc, updates } = fakeClient(
      { scheduled_posts: POSTS, schedules: SCHEDULES, post_metrics_latest: latest },
      { data: [{ post_id: 'own', provider: 'youtube', external_id: 'abc123' }], error: null },
    );
    const live = await liveCountsFor(client, 'user-1', { personaId: PERSONA }, { provider: null, accountId: null });
    expect(rpc).toHaveBeenCalledWith('claim_post_metrics_refresh', expect.objectContaining({
      p_user_id: 'user-1',
      p_min_age: '3600 seconds',
      p_series: false,
      p_targets: [{ post_id: 'own', provider: 'youtube', account_id: 'yt', external_id: 'abc123' }],
    }));
    expect(fetchLiveCounters).toHaveBeenCalledTimes(1);
    expect(updates[0]?.values).toMatchObject({ views: 77, account_id: 'yt' });
    expect(updates[0]?.filters).toContainEqual(['user_id', 'user-1']);
    expect(live).toEqual([expect.objectContaining({ postId: 'own', views: 77, viewsPerDay: 77 })]);
  });

  it('answers no live counts, and logs, when a read fails', async () => {
    const { client } = fakeClient({ scheduled_posts: { data: null, error: { message: 'down' } } });
    expect(await liveCountsFor(client, 'user-1', { personaId: null }, { provider: null, accountId: null })).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('[metrics-live] live posts unavailable', { error: 'live posts lookup failed: down' });
    const failingClaim = fakeClient({ scheduled_posts: POSTS, schedules: SCHEDULES }, { data: null, error: { message: 'busy' } });
    expect(await liveCountsFor(failingClaim.client, 'user-1', { personaId: null }, { provider: null, accountId: null })).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('[metrics-live] live counts unavailable', { error: 'live refresh claim failed: busy' });
  });

  it('answers the cached readings and schedules the claimed refresh in the background', async () => {
    vi.mocked(fetchLiveCounters).mockResolvedValue({ views: 77, likes: 1, comments: 0, saves: null });
    const latest = {
      data: [{
        post_id: 'own', provider: 'youtube', account_id: 'yt', external_id: 'abc123',
        views: 12, likes: 1, comments: 0, saves: null, fetched_at: '2026-12-02T00:00:00.000Z',
      }],
      error: null,
    };
    const { client } = fakeClient(
      { scheduled_posts: POSTS, schedules: SCHEDULES, post_metrics_latest: latest },
      { data: [{ post_id: 'own', provider: 'youtube', external_id: 'abc123' }], error: null },
    );
    const live = await liveCountsFor(
      client, 'user-1', { personaId: PERSONA }, { provider: null, accountId: null }, { refresh: 'background' },
    );
    expect(live).toEqual([expect.objectContaining({ postId: 'own', views: 12 })]);
    expect(fetchLiveCounters).not.toHaveBeenCalled();
    expect(scheduledTasks).toHaveLength(1);
    await scheduledTasks[0]();
    expect(fetchLiveCounters).toHaveBeenCalledTimes(1);
  });

  it('runs the background refresh anyway when after() is unavailable', async () => {
    afterAvailable = false;
    vi.mocked(fetchLiveCounters).mockResolvedValue({ views: 77, likes: 1, comments: 0, saves: null });
    const { client } = fakeClient(
      { scheduled_posts: POSTS, schedules: SCHEDULES },
      { data: [{ post_id: 'own', provider: 'youtube', external_id: 'abc123' }], error: null },
    );
    await liveCountsFor(
      client, 'user-1', { personaId: PERSONA }, { provider: null, accountId: null }, { refresh: 'background' },
    );
    await vi.waitFor(() => expect(fetchLiveCounters).toHaveBeenCalledTimes(1));
  });
});

describe('youtubeSeriesFor', () => {
  it('reads the Analytics daily series from the publish day and stores it', async () => {
    vi.mocked(queryVideoDailySeries).mockResolvedValue({ kind: 'ok', days: [{ date: '2026-12-01', views: 5, likes: 0, comments: 0 }] });
    const { client, rpc, updates } = fakeClient(
      {
        post_metrics_latest: {
          data: [{ post_id: 'own', provider: 'youtube', external_id: 'abc123', daily_series: [{ date: '2026-12-01', views: 5 }], series_fetched_at: '2026-12-02T00:00:00.000Z' }],
          error: null,
        },
      },
      { data: [{ post_id: 'own', provider: 'youtube', external_id: 'abc123' }], error: null },
    );
    const series = await youtubeSeriesFor(client, 'user-1', [
      { id: 'own', personaId: PERSONA, publishedAt: '2026-12-01T00:00:00.000Z', outcomes: [YT] },
    ], null);
    expect(rpc).toHaveBeenCalledWith('claim_post_metrics_refresh', expect.objectContaining({ p_series: true }));
    expect(queryVideoDailySeries).toHaveBeenCalledWith('client', expect.objectContaining({ videoId: 'abc123', startDate: '2026-12-01' }));
    expect(updates[0]?.values).toMatchObject({ daily_series: [{ date: '2026-12-01', views: 5, likes: 0, comments: 0 }] });
    expect(series[0]?.days).toEqual([{ date: '2026-12-01', views: 5, likes: null, comments: null }]);
  });
});
