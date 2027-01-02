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
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/upload/handlers', () => ({ getAuthenticatedClient: vi.fn(async () => 'client') }));
vi.mock('@/lib/youtube-analytics', () => ({
  analyticsDate: (date: Date) => date.toISOString().slice(0, 10),
  queryVideoDailySeries: vi.fn(),
}));
vi.mock('@/lib/youtube', () => ({ YOUTUBE_STATISTICS_MAX_IDS: 50 }));
vi.mock('../provider-counters', () => ({ fetchLiveCounters: vi.fn(), fetchYouTubeCounters: vi.fn() }));
vi.mock('../youtube-account-resolution', () => ({
  resolveYouTubeMetricsTarget: vi.fn(async (_userId: string, target: unknown) => target),
}));

import { counterSeriesFor, liveCountsFor, loadLivePosts, storeDailySnapshots, youtubeSeriesFor } from '../live-counts-store';
import { fetchLiveCounters, fetchYouTubeCounters } from '../provider-counters';
import { queryVideoDailySeries } from '@/lib/youtube-analytics';
import { logger } from '@/lib/logger';
import { trackApiEvent } from '@/lib/analytics';
import { METRICS_NONE } from '../metrics-query';
import { TumblrError } from '@/lib/errors';

const PERSONA = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const YT = { provider: 'youtube', accountId: 'yt', status: 'published', videoUrl: 'https://www.youtube.com/shorts/abc123' };

const WINDOW = { since: '2026-11-20', until: '2026-12-28' };

type Result = { data: unknown; error: unknown };

function pageOf(result: Result | undefined, from: number, to: number): Result {
  if (result === undefined) return { data: [], error: null };
  return Array.isArray(result.data) ? { ...result, data: result.data.slice(from, to + 1) } : result;
}

function fakeClient(tables: Record<string, Result>, rpcResult: Result = { data: [], error: null }, upsertErrors: Record<string, unknown> = {}, updateError: unknown = null) {
  const updates: Array<{ values: Record<string, unknown>; filters: unknown[][] }> = [];
  const upserts: Array<{ table: string; values: Record<string, unknown>; options: unknown }> = [];
  const inserts: Array<{ table: string; values: Record<string, unknown> }> = [];
  const builder = (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'not', 'in', 'order', 'gte', 'lte']) chain[method] = () => chain;
    chain.limit = async () => tables[table] ?? { data: [], error: null };
    chain.range = async (from: number, to: number) => pageOf(tables[table], from, to);
    chain.upsert = async (values: Record<string, unknown>, options: unknown) => {
      upserts.push({ table, values, options });
      return { data: null, error: upsertErrors[table] ?? null };
    };
    chain.insert = async (values: Record<string, unknown>) => {
      inserts.push({ table, values });
      return { data: null, error: upsertErrors[table] ?? null };
    };
    chain.update = (values: Record<string, unknown>) => {
      const entry = { values, filters: [] as unknown[][] };
      updates.push(entry);
      const updateChain: Record<string, unknown> = {
        eq: (...args: unknown[]) => {
          entry.filters.push(args);
          return updateChain;
        },
        then: (resolve: (value: Result) => void) => resolve({ data: null, error: updateError }),
      };
      return updateChain;
    };
    return chain;
  };
  const rpc = vi.fn(async () => rpcResult);
  return { client: { from: vi.fn(builder), rpc } as unknown as SupabaseClient, rpc, updates, upserts, inserts };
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

  it('defers the next refresh a week when the post is gone from the provider', async () => {
    vi.mocked(fetchLiveCounters).mockRejectedValue(new TumblrError(
      'api_error',
      'Tumblr blog API endpoint was not found. Check the blog URL or reconnect the blog.',
      404,
    ));
    const posts = {
      data: [{
        id: 'own', schedule_id: 's-own', published_at: '2026-12-01T00:00:00.000Z',
        publish_outcomes: [{ provider: 'tumblr', accountId: 't:blog', status: 'published', postId: '837' }],
      }],
      error: null,
    };
    const { client, updates } = fakeClient(
      { scheduled_posts: posts, schedules: SCHEDULES, post_metrics_latest: { data: [], error: null } },
      { data: [{ post_id: 'own', provider: 'tumblr', external_id: '837' }], error: null },
    );
    const before = Date.now();
    await liveCountsFor(client, 'user-1', { personaId: PERSONA }, { provider: null, accountId: null });
    expect(updates).toHaveLength(1);
    expect(updates[0]?.values).toMatchObject({ account_id: 't:blog' });
    const until = Date.parse(String(updates[0]?.values.refresh_claimed_at));
    expect(until - before).toBeGreaterThan(6.9 * 24 * 60 * 60 * 1000);
    expect(until - before).toBeLessThan(7.1 * 24 * 60 * 60 * 1000);
    expect(updates[0]?.filters).toContainEqual(['external_id', '837']);
    expect(logger.info).toHaveBeenCalledWith(
      '[metrics-live] live count skipped: post no longer exists on the provider',
      { postId: 'own', provider: 'tumblr', account_id: 't:blog', externalId: '837', status: 404 },
    );
    expect(logger.warn).not.toHaveBeenCalledWith('[metrics-live] live count not read', expect.anything());
  });

  it('warns and still answers when the media-gone backoff write fails', async () => {
    vi.mocked(fetchLiveCounters).mockRejectedValue(new TumblrError('api_error', 'gone', 404));
    const posts = {
      data: [{
        id: 'own', schedule_id: 's-own', published_at: '2026-12-01T00:00:00.000Z',
        publish_outcomes: [{ provider: 'tumblr', accountId: 't:blog', status: 'published', postId: '837' }],
      }],
      error: null,
    };
    const { client } = fakeClient(
      { scheduled_posts: posts, schedules: SCHEDULES, post_metrics_latest: { data: [], error: null } },
      { data: [{ post_id: 'own', provider: 'tumblr', external_id: '837' }], error: null },
      {},
      { message: 'write down' },
    );
    const live = await liveCountsFor(client, 'user-1', { personaId: PERSONA }, { provider: null, accountId: null });
    expect(live).toEqual([expect.objectContaining({ postId: 'own' })]);
    expect(logger.warn).toHaveBeenCalledWith('[metrics-live] media-gone backoff write failed', {
      postId: 'own',
      provider: 'tumblr',
      account_id: 't:blog',
      externalId: '837',
      status: 404,
      error: 'live refresh backoff write failed: write down',
    });
    expect(logger.warn).not.toHaveBeenCalledWith('[metrics-live] live counts unavailable', expect.anything());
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
      client, 'user-1', { personaId: PERSONA }, { provider: null, accountId: null }, { refresh: 'background', ...WINDOW },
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
      client, 'user-1', { personaId: PERSONA }, { provider: null, accountId: null }, { refresh: 'background', ...WINDOW },
    );
    await vi.waitFor(() => expect(fetchLiveCounters).toHaveBeenCalledTimes(1));
  });
});

describe('daily snapshots on save', () => {
  it('upserts the refreshed counters as the daily snapshot for the fetch day', async () => {
    vi.mocked(fetchLiveCounters).mockResolvedValue({ views: 77, likes: 1, comments: 0, saves: null });
    const { client, upserts } = fakeClient(
      { scheduled_posts: POSTS, schedules: SCHEDULES, post_metrics_latest: { data: [], error: null } },
      { data: [{ post_id: 'own', provider: 'youtube', external_id: 'abc123' }], error: null },
    );
    await liveCountsFor(client, 'user-1', { personaId: PERSONA }, { provider: null, accountId: null });
    expect(upserts).toEqual([{
      table: 'post_metrics_snapshots',
      values: {
        post_id: 'own',
        user_id: 'user-1',
        provider: 'youtube',
        account_id: 'yt',
        external_id: 'abc123',
        day: new Date().toISOString().slice(0, 10),
        views: 77,
        likes: 1,
        comments: 0,
        saves: null,
      },
      options: { onConflict: 'post_id,provider,external_id,day' },
    }]);
  });

  it('keeps the live counts when the daily snapshot write fails, and logs the failure', async () => {
    vi.mocked(fetchLiveCounters).mockResolvedValue({ views: 77, likes: 1, comments: 0, saves: null });
    const { client, updates } = fakeClient(
      { scheduled_posts: POSTS, schedules: SCHEDULES, post_metrics_latest: { data: [], error: null } },
      { data: [{ post_id: 'own', provider: 'youtube', external_id: 'abc123' }], error: null },
      { post_metrics_snapshots: { message: 'relation missing' } },
    );
    const live = await liveCountsFor(client, 'user-1', { personaId: PERSONA }, { provider: null, accountId: null });
    expect(updates[0]?.values).toMatchObject({ views: 77 });
    expect(live).toEqual([expect.objectContaining({ postId: 'own' })]);
    expect(logger.warn).not.toHaveBeenCalledWith('[metrics-live] live counts unavailable', expect.anything());
    expect(logger.warn).toHaveBeenCalledWith('[metrics-live] daily metrics snapshot write failed', {
      post_id: 'own',
      provider: 'youtube',
      external_id: 'abc123',
      error: 'relation missing',
    });
  });
});

describe('counterSeriesFor', () => {
  it('turns the stored daily snapshots of a non-YouTube post into day-over-day deltas', async () => {
    const daily = {
      data: [
        { post_id: 'ig-post', provider: 'instagram', external_id: 'ig-postext', day: '2026-12-09', views: 100, likes: 10, comments: 2 },
        { post_id: 'ig-post', provider: 'instagram', external_id: 'ig-postext', day: '2026-12-10', views: 160, likes: 14, comments: 3 },
      ],
      error: null,
    };
    const { client } = fakeClient({ post_metrics_latest: { data: [], error: null }, post_metrics_snapshots: daily });
    const series = await counterSeriesFor(client, 'user-1', [
      {
        id: 'ig-post', personaId: PERSONA, publishedAt: '2026-12-01T00:00:00.000Z',
        outcomes: [{ provider: 'instagram', accountId: 'ig', status: 'published', postId: 'ig-postext' }],
      },
    ], { refresh: 'background', ...WINDOW });
    expect(series).toHaveLength(1);
    expect(series[0]?.target.provider).toBe('instagram');
    expect(series[0]?.days).toEqual([
      { date: '2026-12-09', views: null, likes: null, comments: null },
      { date: '2026-12-10', views: 60, likes: 4, comments: 1 },
    ]);
  });

  it('answers an empty series, and logs, when the snapshot read fails', async () => {
    const { client } = fakeClient({
      post_metrics_latest: { data: [], error: null },
      post_metrics_snapshots: { data: null, error: { message: 'relation missing' } },
    });
    const series = await counterSeriesFor(client, 'user-1', [
      {
        id: 'ig-post', personaId: PERSONA, publishedAt: '2026-12-01T00:00:00.000Z',
        outcomes: [{ provider: 'instagram', accountId: 'ig', status: 'published', postId: 'ig-postext' }],
      },
    ], { refresh: 'background', ...WINDOW });
    expect(series).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('[metrics-live] counter series unavailable', {
      error: 'daily metrics lookup failed: relation missing',
    });
  });

  it('reads the snapshots newest first so a capped read keeps the newest days', async () => {
    const orderCalls: Array<{ table: string; column: string; options: unknown }> = [];
    const tables: Record<string, Result> = {
      post_metrics_latest: { data: [], error: null },
      post_metrics_snapshots: {
        data: [
          { post_id: 'ig-post', provider: 'instagram', external_id: 'ig-postext', day: '2026-12-10', views: 160, likes: 14, comments: 3 },
          { post_id: 'ig-post', provider: 'instagram', external_id: 'ig-postext', day: '2026-12-09', views: 100, likes: 10, comments: 2 },
        ],
        error: null,
      },
    };
    const builder = (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'not', 'in', 'gte', 'lte']) chain[method] = () => chain;
      chain.order = (column: string, options: unknown) => {
        orderCalls.push({ table, column, options });
        return chain;
      };
      chain.range = async (from: number, to: number) => pageOf(tables[table], from, to);
      return chain;
    };
    const client = { from: vi.fn(builder), rpc: vi.fn(async () => ({ data: [], error: null })) } as unknown as SupabaseClient;
    const series = await counterSeriesFor(client, 'user-1', [
      {
        id: 'ig-post', personaId: PERSONA, publishedAt: '2026-12-01T00:00:00.000Z',
        outcomes: [{ provider: 'instagram', accountId: 'ig', status: 'published', postId: 'ig-postext' }],
      },
    ], { refresh: 'background', ...WINDOW });
    expect(orderCalls).toContainEqual({ table: 'post_metrics_snapshots', column: 'day', options: { ascending: false } });
    expect(series[0]?.days).toEqual([
      { date: '2026-12-09', views: null, likes: null, comments: null },
      { date: '2026-12-10', views: 60, likes: 4, comments: 1 },
    ]);
  });
});

describe('storeDailySnapshots', () => {
  const video = (id: string) => ({
    id, schedule_id: null, published_at: '2026-12-01T00:00:00.000Z',
    publish_outcomes: [{ ...YT, videoUrl: `https://www.youtube.com/shorts/${id}` }],
  });

  it('writes one snapshot per post for the day, and the latest counts, in one write each', async () => {
    vi.mocked(fetchYouTubeCounters).mockResolvedValue(new Map([
      ['v1', { views: 10, likes: 1, comments: 0, saves: null }],
      ['v2', { views: 20, likes: 2, comments: 0, saves: null }],
    ]));
    const { client, upserts, inserts } = fakeClient({ scheduled_posts: { data: [video('v1'), video('v2')], error: null } });
    await expect(storeDailySnapshots(client, 'user-1')).resolves.toBe(2);
    expect(fetchYouTubeCounters).toHaveBeenCalledExactlyOnceWith('user-1', 'yt', ['v1', 'v2']);
    const today = new Date().toISOString().slice(0, 10);
    expect(upserts.map((entry) => entry.table)).toEqual(['post_metrics_snapshots', 'post_metrics_latest']);
    expect(upserts[0]?.values).toEqual([
      expect.objectContaining({ post_id: 'v1', user_id: 'user-1', day: today, views: 10 }),
      expect.objectContaining({ post_id: 'v2', user_id: 'user-1', day: today, views: 20 }),
    ]);
    expect(upserts[1]?.values).toEqual([
      expect.objectContaining({ post_id: 'v1', last_attempt_reason: null }),
      expect.objectContaining({ post_id: 'v2', last_attempt_reason: null }),
    ]);
    expect(inserts).toEqual([{
      table: 'metrics_daily_summaries',
      values: [expect.objectContaining({
        user_id: 'user-1', provider: 'youtube', expected: 2, read_counters: 2, views_reported: 2,
      })],
    }]);
    expect(trackApiEvent).toHaveBeenCalledWith('metrics_daily_summary', expect.objectContaining({
      user_id: 'user-1', provider: 'youtube', expected: 2, read_counters: 2,
    }));
  });

  it('persists a no-counters attempt without touching counters, plus its summary', async () => {
    const blog = {
      id: 'b1', schedule_id: null, published_at: '2026-12-01T00:00:00.000Z',
      publish_outcomes: [{ provider: 'wordpress', accountId: 'wp', status: 'published', postId: '42' }],
    };
    const { client, upserts, inserts } = fakeClient({ scheduled_posts: { data: [blog], error: null } });
    await expect(storeDailySnapshots(client, 'user-1')).resolves.toBe(0);
    expect(upserts).toEqual([{
      table: 'post_metrics_latest',
      values: [expect.objectContaining({
        post_id: 'b1', provider: 'wordpress', last_attempt_reason: 'no_counters',
      })],
      options: { onConflict: 'post_id,provider,external_id' },
    }]);
    const attempt = (upserts[0]?.values as unknown as Array<Record<string, unknown>>)[0];
    expect(attempt).not.toHaveProperty('views');
    expect(attempt).not.toHaveProperty('fetched_at');
    expect(inserts[0]?.values).toEqual([expect.objectContaining({
      provider: 'wordpress', expected: 1, read_counters: 0, failed_by_reason: { no_counters: 1 },
    })]);
  });

  it.each(['post_metrics_snapshots', 'post_metrics_latest'])('fails when the %s write fails', async (table) => {
    vi.mocked(fetchLiveCounters).mockResolvedValue({ views: 1, likes: 0, comments: 0, saves: null });
    const { client } = fakeClient({ scheduled_posts: { data: [video('v1')], error: null } }, undefined, { [table]: { message: 'down' } });
    await expect(storeDailySnapshots(client, 'user-1')).rejects.toThrow('write failed: down');
  });
});

describe('counterSeriesFor on many posts', () => {
  it('reads every snapshot page and keeps posts past the live limit', async () => {
    const posts = Array.from({ length: 60 }, (_, index) => ({
      id: `p${index}`, personaId: PERSONA, publishedAt: '2026-11-01T00:00:00.000Z',
      outcomes: [{ provider: 'instagram', accountId: 'ig', status: 'published', postId: `x${index}` }],
    }));
    const rows = Array.from({ length: 10 }, (_, day) => posts.map((post, index) => ({
      post_id: post.id, provider: 'instagram', external_id: `x${index}`,
      day: `2026-12-${20 - day}`, views: 100 - day, likes: 0, comments: 0,
    }))).flat();
    const { client } = fakeClient({ post_metrics_snapshots: { data: rows, error: null } });
    const series = await counterSeriesFor(client, 'user-1', posts, { refresh: 'background', maxPosts: posts.length, ...WINDOW });
    expect(series).toHaveLength(60);
    expect(series.every((entry) => entry.days?.length === 10)).toBe(true);
    expect(series[59]?.days?.at(1)).toEqual({ date: '2026-12-12', views: 1, likes: 0, comments: 0 });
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
